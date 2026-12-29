import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Eye,
  Mail,
  Phone,
  Calendar,
  Award,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useHodStream } from '../../context/HodStreamContext';

const OUTGOING_CATEGORY_TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'MINOR_1', label: 'Minor 1' },
  { id: 'MINOR_2', label: 'Minor 2' },
  { id: 'MDC', label: 'MDC' },
  { id: 'LANGUAGE', label: 'Language' },
];

const getAttendanceStatusPill = (statusVal) => {
  if (statusVal === 'PRESENT') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (statusVal === 'LATE') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (statusVal === 'ABSENT') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (statusVal === 'EXCUSED') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
};

export default function InterDepartmentStudentsExplorer({
  departmentId = '',
  departmentName = '',
  batch = '',
  semester = '',
  role = 'HOD',
  readOnly = true,
  filterContext = null,
  initialDirection = 'incoming',
  showBatchSemesterFilters = true,
  onBack = null,
}) {
  const { user } = useAuth();
  const hodStream = useHodStream();
  const isEnglishDept = Boolean(hodStream?.isEnglishDept);
  const activeCourse = hodStream?.activeCourse || null;
  const activeStream = hodStream?.activeStream || '';

  const effDeptId = departmentId || filterContext?.department_id || '';
  const controlledBatch = batch || filterContext?.academic_year_name || '';
  const controlledSemester = semester || (filterContext?.semester ? String(filterContext.semester) : '');
  const filterAcademicLevel = filterContext?.academic_level || '';

  const [direction, setDirection] = useState(initialDirection === 'outgoing' ? 'outgoing' : 'incoming');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Shared Batch & Semester state (used when not locked by parent top nav)
  const [localBatch, setLocalBatch] = useState(controlledBatch || 'ALL');
  const [localSemester, setLocalSemester] = useState(controlledSemester || 'ALL');

  // Incoming state
  const [incomingData, setIncomingData] = useState(null);
  const [inCourseType, setInCourseType] = useState('ALL');
  const [inHomeDept, setInHomeDept] = useState('ALL');
  const [inSelectedSubjectId, setInSelectedSubjectId] = useState(null);
  const [inSelectedBasketItemId, setInSelectedBasketItemId] = useState(null);

  // Outgoing state
  const [outgoingData, setOutgoingData] = useState(null);
  const [outCategory, setOutCategory] = useState('ALL');
  const [outDestDept, setOutDestDept] = useState('ALL');
  const [outSubjectId, setOutSubjectId] = useState('ALL');
  const [outDate, setOutDate] = useState('');

  // Shared search, sort, modal
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState('student_name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [detailRow, setDetailRow] = useState(null);

  useEffect(() => {
    if (controlledBatch) setLocalBatch(controlledBatch);
  }, [controlledBatch]);

  useEffect(() => {
    if (controlledSemester) setLocalSemester(String(controlledSemester));
  }, [controlledSemester]);

  const effBatch = controlledBatch || localBatch;
  const effSemester = controlledSemester || localSemester;

  const fetchInterDeptData = useCallback(
    async (isBackground = false) => {
      try {
        if (isBackground) setRefreshing(true);
        else setLoading(true);
        setError('');

        const baseParams = {};
        if (filterAcademicLevel) {
          baseParams.academic_level = filterAcademicLevel;
        }
        if (role === 'PRINCIPAL' && effDeptId) {
          baseParams.department_id = effDeptId;
        }
        if (effBatch && effBatch !== 'ALL') baseParams.batch = effBatch;
        if (effSemester && effSemester !== 'ALL') baseParams.semester = effSemester;
        if (role === 'HOD' && isEnglishDept && activeCourse?.id) baseParams.course_id = activeCourse.id;
        if (role === 'HOD' && isEnglishDept && activeStream) baseParams.stream = activeStream;
        if (searchQuery.trim()) baseParams.search = searchQuery.trim();

        const incomingParams = { ...baseParams };
        if (inCourseType && inCourseType !== 'ALL') incomingParams.course_type = inCourseType;
        if (inHomeDept && inHomeDept !== 'ALL') incomingParams.home_dept = inHomeDept;
        if (inSelectedBasketItemId) incomingParams.basket_item_id = inSelectedBasketItemId;
        else if (inSelectedSubjectId) incomingParams.subject_id = inSelectedSubjectId;

        const outgoingParams = { ...baseParams };
        if (outCategory && outCategory !== 'ALL') outgoingParams.category = outCategory;
        if (outDestDept && outDestDept !== 'ALL') outgoingParams.destination_dept = outDestDept;
        if (outSubjectId && outSubjectId !== 'ALL') outgoingParams.subject_id = outSubjectId;
        if (outDate) outgoingParams.date = outDate;

        const [inRes, outRes] = await Promise.all([
          apiClient.get('/students/inter-departmental/', { params: incomingParams }).catch((err) => ({ __err: err })),
          apiClient.get('/students/external-outgoing/', { params: outgoingParams }).catch((err) => ({ __err: err })),
        ]);

        if (inRes?.__err && outRes?.__err) {
          throw inRes.__err;
        }

        if (!inRes?.__err) {
          setIncomingData(inRes.data || null);
        }
        if (!outRes?.__err) {
          setOutgoingData(outRes.data || null);
        }
      } catch (err) {
        console.error('Failed to load Inter-Departmental records:', err);
        setError(err?.response?.data?.detail || 'Failed to load Inter-Departmental student records.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      role,
      filterAcademicLevel,
      effDeptId,
      effBatch,
      effSemester,
      isEnglishDept,
      activeCourse?.id,
      activeStream,
      searchQuery,
      inCourseType,
      inHomeDept,
      inSelectedBasketItemId,
      inSelectedSubjectId,
      outCategory,
      outDestDept,
      outSubjectId,
      outDate,
    ]
  );

  useEffect(() => {
    fetchInterDeptData(false);
  }, [fetchInterDeptData]);

  // Reset sub-filters when switching department
  useEffect(() => {
    setInHomeDept('ALL');
    setInCourseType('ALL');
    setInSelectedSubjectId(null);
    setInSelectedBasketItemId(null);
    setOutDestDept('ALL');
    setOutCategory('ALL');
    setOutSubjectId('ALL');
  }, [effDeptId]);

  const resolvedDeptLabel =
    departmentName ||
    filterContext?.department_name ||
    incomingData?.department?.name ||
    outgoingData?.department?.name ||
    user?.department_name ||
    'Department';

  const batchOptions = useMemo(() => {
    const set = new Set([
      ...(incomingData?.filter_options?.batches || []),
      ...(outgoingData?.filter_options?.batches || []),
    ]);
    return Array.from(set).sort().reverse();
  }, [incomingData, outgoingData]);

  const semesterOptions = useMemo(() => {
    const set = new Set([
      ...(incomingData?.filter_options?.semesters || []),
      ...(outgoingData?.filter_options?.semesters || []),
    ]);
    return Array.from(set)
      .map(Number)
      .filter((n) => !Number.isNaN(n))
      .sort((a, b) => a - b);
  }, [incomingData, outgoingData]);

  const incomingStudents = useMemo(
    () => (Array.isArray(incomingData?.students) ? incomingData.students : []),
    [incomingData]
  );
  const incomingSummaries = useMemo(
    () => (Array.isArray(incomingData?.course_summaries) ? incomingData.course_summaries : []),
    [incomingData]
  );
  const incomingHomeDepts = useMemo(
    () => incomingData?.filter_options?.home_departments || [],
    [incomingData]
  );
  const incomingCourseTypes = useMemo(
    () => incomingData?.filter_options?.course_types || [{ id: 'ALL', label: 'All' }],
    [incomingData]
  );

  const outgoingStudents = useMemo(
    () => (Array.isArray(outgoingData?.students) ? outgoingData.students : []),
    [outgoingData]
  );
  const outgoingDestDepts = useMemo(
    () => outgoingData?.filter_options?.teaching_departments || [],
    [outgoingData]
  );
  const outgoingSubjects = useMemo(
    () => outgoingData?.filter_options?.subjects || [],
    [outgoingData]
  );
  const outgoingCategories = useMemo(
    () => outgoingData?.filter_options?.categories || OUTGOING_CATEGORY_TABS,
    [outgoingData]
  );

  const activeRawStudents = direction === 'incoming' ? incomingStudents : outgoingStudents;

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const renderSortIcon = (field) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 ml-1 inline-block" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#085447] ml-1 inline-block" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#085447] ml-1 inline-block" />
    );
  };

  const sortedStudents = useMemo(() => {
    const list = [...activeRawStudents];
    list.sort((a, b) => {
      let aVal = '';
      let bVal = '';

      if (sortField === 'student_name') {
        aVal = (a.student_name || '').toLowerCase();
        bVal = (b.student_name || '').toLowerCase();
      } else if (sortField === 'register_number') {
        aVal = (a.roll_number || a.register_number || a.admission_number || '').toLowerCase();
        bVal = (b.roll_number || b.register_number || b.admission_number || '').toLowerCase();
      } else if (sortField === 'home_department') {
        aVal = (a.home_dept_name || a.home_dept_code || '').toLowerCase();
        bVal = (b.home_dept_name || b.home_dept_code || '').toLowerCase();
      } else if (sortField === 'destination_dept') {
        aVal = (
          a.destination_dept_name ||
          a.teaching_dept_name ||
          a.destination_dept_code ||
          a.teaching_dept_code ||
          ''
        ).toLowerCase();
        bVal = (
          b.destination_dept_name ||
          b.teaching_dept_name ||
          b.destination_dept_code ||
          b.teaching_dept_code ||
          ''
        ).toLowerCase();
      } else if (sortField === 'course_stream') {
        aVal = `${a.stream || a.category_label || ''} ${a.course_name || a.subject_name || ''}`.toLowerCase();
        bVal = `${b.stream || b.category_label || ''} ${b.course_name || b.subject_name || ''}`.toLowerCase();
      } else if (sortField === 'attendance') {
        aVal = a.attendance_percentage ?? -1;
        bVal = b.attendance_percentage ?? -1;
      } else if (sortField === 'internal_marks') {
        const aPct = direction === 'incoming' ? a.internal_marks?.percentage : a.marks?.obtained;
        const bPct = direction === 'incoming' ? b.internal_marks?.percentage : b.marks?.obtained;
        aVal = aPct ?? -1;
        bVal = bPct ?? -1;
      }

      if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
    return list;
  }, [activeRawStudents, sortField, sortDirection, direction]);

  const handleToggleIncomingCard = (card) => {
    if (
      String(inSelectedBasketItemId) === String(card.basket_item_id) ||
      String(inSelectedSubjectId) === String(card.subject_id)
    ) {
      setInSelectedBasketItemId(null);
      setInSelectedSubjectId(null);
    } else {
      setInSelectedBasketItemId(card.basket_item_id);
      setInSelectedSubjectId(card.subject_id);
    }
  };

  const handleExportCSV = () => {
    if (sortedStudents.length === 0) return;
    const isIncoming = direction === 'incoming';
    const headers = isIncoming
      ? [
          'Student Name',
          'Roll No',
          'Register No',
          'Home / Parent Department',
          'Batch & Semester',
          'Category',
          'Course Code',
          'Course Name',
          'Faculty Instructor',
          'Attendance',
          'Internal Marks',
        ]
      : [
          'Student Name',
          'Roll No',
          'Register No',
          'Home Department',
          'Destination Department',
          'Batch & Semester',
          'Category',
          'Course Code',
          'Course Name',
          'Faculty Instructor',
          'Attendance',
          'Marks',
        ];

    const rows = sortedStudents.map((s) =>
      isIncoming
        ? [
            `"${s.student_name || ''}"`,
            `"${s.roll_number || ''}"`,
            `"${s.register_number || s.admission_number || ''}"`,
            `"${s.home_dept_name || s.home_dept_code || ''}"`,
            `"${s.batch_sem_display || ''}"`,
            `"${s.stream || s.paper_type || ''}"`,
            `"${s.course_code || ''}"`,
            `"${s.course_name || ''}"`,
            `"${s.faculty_name || ''}"`,
            `"${s.attendance_display || ''}"`,
            `"${s.marks_display || ''}"`,
          ]
        : [
            `"${s.student_name || ''}"`,
            `"${s.roll_number || ''}"`,
            `"${s.register_number || s.admission_number || ''}"`,
            `"${s.home_dept_name || s.home_dept_code || ''}"`,
            `"${s.destination_dept_name || s.teaching_dept_name || ''}"`,
            `"${s.batch_sem_display || ''}"`,
            `"${s.category_label || s.paper_type || ''}"`,
            `"${s.subject_code || ''}"`,
            `"${s.subject_name || ''}"`,
            `"${s.faculty_name || ''}"`,
            `"${s.attendance_display || ''}"`,
            `"${s.marks_display || ''}"`,
          ]
    );

    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute(
      'download',
      `${direction}_inter_dept_${resolvedDeptLabel.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 animate-fadeIn pb-12 font-sans">
      {/* Header Banner + Back Button + Incoming/Outgoing Toggle */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            {typeof onBack === 'function' && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                  External / Inter-Department (Minor &amp; MDC)
                </h2>
                {readOnly && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold uppercase tracking-wider bg-teal-50 text-[#085447] border border-teal-200/80">
                    <Eye className="w-3 h-3" />
                    <span>View-Only</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {resolvedDeptLabel}
                {effBatch && effBatch !== 'ALL' ? ` · Batch ${effBatch}` : ''}
                {effSemester && effSemester !== 'ALL' ? ` · Semester ${effSemester}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fetchInterDeptData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition cursor-pointer disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={sortedStudents.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#085447] bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Direction Switcher Tabs (Incoming Students vs Outgoing Students) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={() => {
              setDirection('incoming');
              setSortField('student_name');
              setSortDirection('asc');
            }}
            className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition cursor-pointer ${
              direction === 'incoming'
                ? 'bg-[#085447] text-white border-[#085447] shadow-sm'
                : 'bg-slate-50/70 text-slate-700 border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  direction === 'incoming' ? 'bg-white/15 text-emerald-200' : 'bg-teal-50 text-[#085447]'
                }`}
              >
                <ArrowDownLeft className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold">Incoming Students</div>
                <div
                  className={`text-[11px] truncate ${
                    direction === 'incoming' ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
                  Other dept students studying Minor / MDC in {resolvedDeptLabel}
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-black shrink-0 ml-2 ${
                direction === 'incoming' ? 'bg-white text-[#085447]' : 'bg-white border border-slate-200 text-slate-800'
              }`}
            >
              {incomingStudents.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDirection('outgoing');
              setSortField('destination_dept');
              setSortDirection('asc');
            }}
            className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition cursor-pointer ${
              direction === 'outgoing'
                ? 'bg-[#085447] text-white border-[#085447] shadow-sm'
                : 'bg-slate-50/70 text-slate-700 border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  direction === 'outgoing' ? 'bg-white/15 text-emerald-200' : 'bg-amber-50 text-amber-700'
                }`}
              >
                <ArrowUpRight className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold">Outgoing Students</div>
                <div
                  className={`text-[11px] truncate ${
                    direction === 'outgoing' ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
                  {resolvedDeptLabel} students enrolled in other dept Minor / MDC courses
                </div>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-black shrink-0 ml-2 ${
                direction === 'outgoing' ? 'bg-white text-[#085447]' : 'bg-white border border-slate-200 text-slate-800'
              }`}
            >
              {outgoingStudents.length}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => fetchInterDeptData(false)} className="font-bold underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          {showBatchSemesterFilters && !controlledBatch && (
            <div className="flex flex-col gap-1 min-w-[140px]">
              <label className="text-[11px] font-bold text-slate-500">Batch / Year</label>
              <select
                value={localBatch}
                onChange={(e) => setLocalBatch(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
              >
                <option value="ALL">All Batches</option>
                {batchOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showBatchSemesterFilters && !controlledSemester && (
            <div className="flex flex-col gap-1 min-w-[130px]">
              <label className="text-[11px] font-bold text-slate-500">Semester</label>
              <select
                value={localSemester}
                onChange={(e) => setLocalSemester(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
              >
                <option value="ALL">All Semesters</option>
                {semesterOptions.map((s) => (
                  <option key={s} value={String(s)}>
                    Semester {s}
                  </option>
                ))}
              </select>
            </div>
          )}

          {direction === 'incoming' ? (
            <>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-slate-500">Course Stream</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {incomingCourseTypes.map((ct) => (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => {
                        setInCourseType(ct.id);
                        setInSelectedBasketItemId(null);
                        setInSelectedSubjectId(null);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        inCourseType === ct.id
                          ? 'bg-[#085447] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {ct.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-[175px]">
                <label className="text-[11px] font-bold text-slate-500">Home / Parent Department</label>
                <select
                  value={inHomeDept}
                  onChange={(e) => setInHomeDept(e.target.value)}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                >
                  <option value="ALL">All Parent Departments</option>
                  {incomingHomeDepts.map((hd) => (
                    <option key={hd.id} value={String(hd.id)}>
                      {hd.name} ({hd.code})
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-slate-500">Course Category</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {outgoingCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setOutCategory(cat.id);
                        setOutSubjectId('ALL');
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        outCategory === cat.id
                          ? 'bg-[#085447] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {cat.label}
                      {typeof cat.count === 'number' ? ` (${cat.count})` : ''}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-[190px]">
                <label className="text-[11px] font-bold text-slate-500">Destination Department</label>
                <select
                  aria-label="Filter by Destination Department"
                  value={outDestDept}
                  onChange={(e) => {
                    setOutDestDept(e.target.value);
                    setOutSubjectId('ALL');
                  }}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                >
                  <option value="ALL">All Destination Departments</option>
                  {outgoingDestDepts.map((td) => (
                    <option key={td.id} value={String(td.id)}>
                      {td.name} ({td.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1 min-w-[180px]">
                <label className="text-[11px] font-bold text-slate-500">Registered Paper</label>
                <select
                  value={outSubjectId}
                  onChange={(e) => setOutSubjectId(e.target.value)}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                >
                  <option value="ALL">All Papers ({outgoingSubjects.length})</option>
                  {outgoingSubjects.map((sub) => (
                    <option key={`${sub.category}-${sub.subject_id}`} value={String(sub.subject_id)}>
                      {sub.subject_code} — {sub.subject_name} ({sub.student_count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1 min-w-[140px]">
                <label className="text-[11px] font-bold text-slate-500">Daily Attendance Date</label>
                <input
                  type="date"
                  value={outDate}
                  onChange={(e) => setOutDate(e.target.value)}
                  className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                />
              </div>
            </>
          )}

          {/* Search Input */}
          <div className="flex-1 min-w-[210px] flex flex-col gap-1">
            <label className="text-[11px] font-bold text-slate-500">Search Student / Course / Dept</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, reg no, paper, or department..."
                className="w-full pl-8 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Incoming Course Summary Chips (when viewing Incoming) */}
      {direction === 'incoming' && incomingSummaries.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {incomingSummaries.map((card) => {
            const isSelected =
              String(inSelectedBasketItemId) === String(card.basket_item_id) ||
              String(inSelectedSubjectId) === String(card.subject_id);
            return (
              <button
                key={`${card.basket_item_id}-${card.subject_id}`}
                type="button"
                onClick={() => handleToggleIncomingCard(card)}
                className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-50/70 border-[#085447] ring-1 ring-[#085447]/30'
                    : 'bg-white border-slate-200/80 hover:border-teal-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-flex px-2 py-0.5 rounded-md bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase">
                      {card.stream || card.paper_type}
                    </span>
                    <div className="text-xs font-black text-slate-900 mt-1.5 truncate">
                      {card.course_code} — {card.course_name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      Faculty: {card.faculty_name}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-black text-[#085447]">
                      {card.enrolled_outside_students_count}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-400">Outside</div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Student Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        {loading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
            <p className="text-xs font-bold">Loading {direction} inter-departmental records...</p>
          </div>
        ) : sortedStudents.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">
              No {direction === 'incoming' ? 'incoming' : 'outgoing'} Minor / MDC registrations found
            </p>
            <p className="text-xs text-slate-500">
              Adjust Department, Batch, Semester, or filter options to inspect registered cross-department students.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th
                    className="py-3 px-4 cursor-pointer hover:text-slate-900"
                    onClick={() => handleSort('student_name')}
                  >
                    Student {renderSortIcon('student_name')}
                  </th>
                  <th
                    className="py-3 px-3 cursor-pointer hover:text-slate-900"
                    onClick={() => handleSort('register_number')}
                  >
                    Roll / Reg No {renderSortIcon('register_number')}
                  </th>
                  <th
                    className="py-3 px-3 cursor-pointer hover:text-slate-900"
                    onClick={() =>
                      handleSort(direction === 'incoming' ? 'home_department' : 'destination_dept')
                    }
                  >
                    {direction === 'incoming' ? 'Home / Parent Dept' : 'Destination Dept'}{' '}
                    {renderSortIcon(direction === 'incoming' ? 'home_department' : 'destination_dept')}
                  </th>
                  <th className="py-3 px-3">Batch / Sem</th>
                  <th
                    className="py-3 px-3 cursor-pointer hover:text-slate-900"
                    onClick={() => handleSort('course_stream')}
                  >
                    Registered Minor / MDC Paper {renderSortIcon('course_stream')}
                  </th>
                  <th className="py-3 px-3">Faculty</th>
                  <th
                    className="py-3 px-3 cursor-pointer hover:text-slate-900"
                    onClick={() => handleSort('attendance')}
                  >
                    Attendance {renderSortIcon('attendance')}
                  </th>
                  <th
                    className="py-3 px-3 cursor-pointer hover:text-slate-900"
                    onClick={() => handleSort('internal_marks')}
                  >
                    Marks {renderSortIcon('internal_marks')}
                  </th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sortedStudents.map((s) => {
                  const deptDisplayName =
                    direction === 'incoming'
                      ? s.home_dept_name || s.home_dept_code || 'External'
                      : s.destination_dept_name ||
                        s.teaching_dept_name ||
                        s.destination_dept_code ||
                        s.teaching_dept_code ||
                        'External';
                  const deptDisplayCode =
                    direction === 'incoming'
                      ? s.home_dept_code
                      : s.destination_dept_code || s.teaching_dept_code;
                  const paperCode = direction === 'incoming' ? s.course_code : s.subject_code;
                  const paperName = direction === 'incoming' ? s.course_name : s.subject_name;
                  const categoryLabel = direction === 'incoming' ? s.stream || s.paper_type : s.category_label || s.paper_type;

                  return (
                    <tr
                      key={`${direction}-${s.registration_id || s.student_id}-${s.basket_item_id || paperCode}`}
                      className="hover:bg-slate-50/70 transition"
                    >
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{s.student_name}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[190px]">
                          {s.email || s.phone || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] font-semibold text-slate-700">
                        <div>{s.roll_number ? `Roll: ${s.roll_number}` : s.admission_number || '—'}</div>
                        {s.register_number && (
                          <div className="text-[10.5px] text-slate-400">{s.register_number}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                            direction === 'incoming'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          <Building2 className="w-3 h-3 shrink-0" />
                          <span>{deptDisplayName}</span>
                          {deptDisplayCode && deptDisplayCode !== deptDisplayName && (
                            <span className="opacity-75">({deptDisplayCode})</span>
                          )}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 font-semibold whitespace-nowrap">
                        {s.batch_sem_display || `${s.admission_batch || ''} S${s.semester || ''}`}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase">
                            {categoryLabel}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-slate-700">
                            {paperCode}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5 truncate max-w-[230px]">
                          {paperName}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 font-medium">{s.faculty_name || '—'}</td>
                      <td className="py-3 px-3">
                        <div
                          className={`inline-flex items-center gap-1 font-bold ${
                            s.attendance_status === 'good'
                              ? 'text-emerald-700'
                              : s.attendance_status === 'warning'
                              ? 'text-amber-700'
                              : s.attendance_status === 'critical'
                              ? 'text-rose-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {s.attendance_status === 'good' && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {s.attendance_status === 'critical' && <AlertTriangle className="w-3.5 h-3.5" />}
                          <span>{s.attendance_display || 'Not recorded'}</span>
                        </div>
                        {direction === 'outgoing' && outDate && s.selected_date_status && (
                          <div className="mt-1">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold border ${getAttendanceStatusPill(
                                s.selected_date_status
                              )}`}
                            >
                              {outDate}: {s.selected_date_status}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {s.marks_display || 'Not entered'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setDetailRow({ ...s, _direction: direction })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#085447] hover:text-white text-slate-700 text-[11px] font-bold transition cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Inspect</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Read-Only Student Detail Modal */}
      {detailRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-gradient-to-r from-[#085447] to-[#107b70] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold">{detailRow.student_name}</h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  {detailRow._direction === 'incoming' ? 'Incoming' : 'Outgoing'} Inter-Department Record ·{' '}
                  {detailRow.batch_sem_display}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Student Identity</div>
                  <div className="font-bold text-slate-900">
                    Roll: {detailRow.roll_number || '—'} · Adm: {detailRow.admission_number || '—'}
                  </div>
                  <div className="text-slate-600 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span>{detailRow.email || '—'}</span>
                  </div>
                  <div className="text-slate-600 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>{detailRow.phone || '—'}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    {detailRow._direction === 'incoming'
                      ? 'Parent Dept & Offered Course'
                      : 'Home Dept -> Destination Dept'}
                  </div>
                  <div className="font-bold text-slate-900">
                    {detailRow._direction === 'incoming'
                      ? `From: ${detailRow.home_dept_name || detailRow.home_dept_code || '—'}`
                      : `${detailRow.home_dept_name || 'Home'} -> ${
                          detailRow.destination_dept_name || detailRow.teaching_dept_name || 'Destination'
                        }`}
                  </div>
                  <div className="text-[#085447] font-bold flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {detailRow.course_code || detailRow.subject_code} —{' '}
                      {detailRow.course_name || detailRow.subject_name}
                    </span>
                  </div>
                  <div className="text-slate-600">Faculty: {detailRow.faculty_name || '—'}</div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#085447]" />
                  <span className="font-bold text-slate-800">
                    Attendance: {detailRow.attendance_display || 'Not recorded'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#085447]" />
                  <span className="font-bold text-slate-800">
                    Marks: {detailRow.marks_display || 'Not entered'}
                  </span>
                </div>
              </div>

              {Array.isArray(detailRow.session_history) && detailRow.session_history.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Daily Session History ({detailRow.session_history.length})
                  </div>
                  <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {detailRow.session_history.map((sh, idx) => (
                      <div key={`sh-${idx}`} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <span className="font-bold text-slate-800">{sh.session_date}</span>
                          <span className="text-slate-400 ml-2">
                            Period {sh.period_number} {sh.period_timing ? `(${sh.period_timing})` : ''}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10.5px] font-bold border ${getAttendanceStatusPill(
                            sh.status
                          )}`}
                        >
                          {sh.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(detailRow.internal_marks?.breakdown) &&
                detailRow.internal_marks.breakdown.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Internal Marks Breakdown
                    </div>
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {detailRow.internal_marks.breakdown.map((b, idx) => (
                        <div key={`mk-${idx}`} className="px-3 py-2 flex items-center justify-between">
                          <span className="font-semibold text-slate-800">
                            {b.title} ({b.assessment_type})
                          </span>
                          <span className="font-mono font-bold text-[#085447]">
                            {b.is_absent
                              ? 'Absent'
                              : b.marks_obtained !== null
                              ? `${b.marks_obtained} / ${b.max_marks}`
                              : 'Pending'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="px-4 py-2 rounded-xl bg-[#085447] text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
