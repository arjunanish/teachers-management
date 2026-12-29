import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Upload,
  FileText,
  Trash2,
  Send,
  Users,
  Clock,
  BarChart3,
  BookOpen,
  FileSpreadsheet,
  ClipboardList,
  Award,
  FolderOpen,
  Loader2,
  CheckCircle2,
  X,
} from 'lucide-react';
import { subjectTeacherService } from '../../../api/subjectTeacher';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'INTERNAL_MARKS', label: 'CCA MARKS', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'UNIVERSITY_PRACTICAL', label: 'ESE Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

const TOPIC_OPTIONS = ['Theory', 'Module 1', 'Module 2', 'Module 3', 'Module 4', 'Module 5'];
const CATEGORY_OPTIONS = ['Lab Practical', 'Lecture Notes', 'Assignment Sheet', 'Question Bank'];
const REFERENCE_OPTIONS = ['Reference Book', 'Standard Textbook', 'External Resource', 'Presentation'];

const MAX_FILE_BYTES = 25 * 1024 * 1024;

const formatBytes = (bytes) => {
  if (!bytes || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export default function CourseNotes() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state || {};
  const fileInputRef = useRef(null);

  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');

  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [inactiveNotice, setInactiveNotice] = useState('');

  const [selectedYear, setSelectedYear] = useState(
    navState.yearNumber ? String(navState.yearNumber) : ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    navState.semesterNumber ? String(navState.semesterNumber) : ''
  );
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(
    navState.assignmentId ? String(navState.assignmentId) : ''
  );

  const [roster, setRoster] = useState([]);
  const [workspaceData, setWorkspaceData] = useState(null);
  const [existingNotes, setExistingNotes] = useState([]);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [materialTitle, setMaterialTitle] = useState('');
  const [topic, setTopic] = useState(TOPIC_OPTIONS[0]);
  const [category, setCategory] = useState(CATEGORY_OPTIONS[0]);
  const [referenceType, setReferenceType] = useState(REFERENCE_OPTIONS[0]);
  const [description, setDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });

  const loadSubjectOptions = useCallback(async () => {
    try {
      setLoadingOptions(true);
      setOptionsError('');
      const data = await subjectTeacherService.getCourseNotesOptions();
      const yrs = Array.isArray(data?.years) ? data.years : [];
      const sems = Array.isArray(data?.semesters) ? data.semesters : [];
      const subs = Array.isArray(data?.subjects) ? data.subjects : [];

      setYears(yrs);
      setSemesters(sems);
      setSubjects(subs);
      setInactiveNotice(data?.status_message || '');

      if (subs.length > 0) {
        const matched =
          subs.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) || subs[0];
        setSelectedYear((prev) => prev || String(matched.year_number ?? ''));
        setSelectedSemester((prev) => prev || String(matched.semester_number ?? ''));
        setSelectedAssignmentId((prev) => prev || String(matched.assignment_id ?? ''));
      } else {
        setSelectedYear('');
        setSelectedSemester('');
        setSelectedAssignmentId('');
      }
    } catch (err) {
      console.error('Failed to load subject options:', err);
      setOptionsError(
        err?.response?.data?.detail || err?.message || 'Unable to load subject options.'
      );
    } finally {
      setLoadingOptions(false);
    }
  }, [selectedAssignmentId]);

  useEffect(() => {
    loadSubjectOptions();
  }, [loadSubjectOptions]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return semesters;
    return semesters.filter((s) => String(s.year_number) === String(selectedYear));
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !selectedSemester || String(sub.semester_number) === String(selectedSemester);
      return yrOk && semOk;
    });
  }, [subjects, selectedYear, selectedSemester]);

  const activeSubject = useMemo(
    () =>
      subjects.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) ||
      navState.subject ||
      null,
    [subjects, selectedAssignmentId, navState.subject]
  );

  const isMbaPg = Boolean(
    activeSubject && (activeSubject.is_mba_pg || isMbaPgContext({ contextData: activeSubject }))
  );
  const isMcaPg = Boolean(
    activeSubject && (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
  );

  const handleYearChange = (yr) => {
    setSelectedYear(yr);
    setStatusMessage({ type: '', text: '' });
    const matchingSems = semesters.filter((s) => String(s.year_number) === String(yr));
    const nextSem = matchingSems[0] ? String(matchingSems[0].semester_number) : '';
    setSelectedSemester(nextSem);

    const matchingSubs = subjects.filter(
      (sub) => String(sub.year_number) === String(yr) && String(sub.semester_number) === nextSem
    );
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const handleSemesterChange = (sem) => {
    setSelectedSemester(sem);
    setStatusMessage({ type: '', text: '' });
    const matchingSubs = subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !sem || String(sub.semester_number) === String(sem);
      return yrOk && semOk;
    });
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const loadNotesContext = useCallback(async (assignmentId) => {
    if (!assignmentId) {
      setRoster([]);
      setWorkspaceData(null);
      setExistingNotes([]);
      return;
    }

    try {
      setLoadingMeta(true);
      const [rosterRes, wsRes, notesList] = await Promise.all([
        subjectTeacherService.getSubjectRoster({ assignmentId }),
        subjectTeacherService.getSubjectWorkspace(assignmentId).catch(() => null),
        subjectTeacherService.getCourseNotes(assignmentId).catch(() => []),
      ]);

      const rawList = Array.isArray(rosterRes?.roster) ? rosterRes.roster : [];
      const seen = new Set();
      const uniqueList = rawList.filter((item) => {
        const key = item.enrollment_id ?? item.student_id ?? item.roll_number;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      setRoster(uniqueList);
      setWorkspaceData(wsRes);
      setExistingNotes(Array.isArray(notesList) ? notesList : []);
    } catch (err) {
      console.error('Failed to load course notes context:', err);
      setRoster([]);
      setExistingNotes([]);
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAssignmentId) {
      loadNotesContext(selectedAssignmentId);
    }
  }, [selectedAssignmentId, loadNotesContext]);

  const weeklyHoursText = useMemo(() => {
    const rawHours =
      workspaceData?.weekly_hours ??
      workspaceData?.class_hours_per_week ??
      workspaceData?.hours_per_week ??
      activeSubject?.weekly_hours ??
      activeSubject?.hours_per_week;
    if (rawHours === undefined || rawHours === null || rawHours === '') return '—';
    return `${rawHours} hrs/Week`;
  }, [workspaceData, activeSubject]);

  const overallAttendanceText = useMemo(() => {
    const directPct =
      workspaceData?.average_attendance ??
      workspaceData?.attendance_percentage ??
      activeSubject?.attendance_percentage;
    if (typeof directPct === 'number' && !Number.isNaN(directPct)) {
      return `${Math.round(directPct)}%`;
    }
    const pcts = roster
      .map((st) => st.attendance_percentage ?? st.attendance_pct)
      .filter((v) => typeof v === 'number' && !Number.isNaN(v));
    if (pcts.length === 0) return '—';
    const avg = pcts.reduce((acc, n) => acc + n, 0) / pcts.length;
    return `${Math.round(avg)}%`;
  }, [workspaceData, activeSubject, roster]);

  const handleFileSelection = (file) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setStatusMessage({ type: 'error', text: 'File size exceeds 25MB limit.' });
      return;
    }
    setStatusMessage({ type: '', text: '' });
    setSelectedFile(file);
  };

  const handleDiscard = () => {
    setMaterialTitle('');
    setTopic(TOPIC_OPTIONS[0]);
    setCategory(CATEGORY_OPTIONS[0]);
    setReferenceType(REFERENCE_OPTIONS[0]);
    setDescription('');
    setSelectedFile(null);
    setStatusMessage({ type: '', text: '' });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handlePublishAndNotify = async (e) => {
    e.preventDefault();
    if (!selectedAssignmentId) return;

    if (!materialTitle.trim()) {
      setStatusMessage({ type: 'error', text: 'Please enter a material title.' });
      return;
    }
    if (!selectedFile) {
      setStatusMessage({ type: 'error', text: 'Please select a PDF or study document file to upload.' });
      return;
    }

    try {
      setPublishing(true);
      setStatusMessage({ type: '', text: '' });

      const formData = new FormData();
      formData.append('assignment_id', String(selectedAssignmentId));
      formData.append('title', materialTitle.trim());
      formData.append('topic', topic);
      formData.append('category', category);
      formData.append('reference_type', referenceType);
      formData.append('description', description.trim());
      formData.append('notify_students', 'true');
      formData.append('file', selectedFile);

      const res = await subjectTeacherService.uploadCourseNote(formData);
      const notified = res?.notified_students ?? 0;
      setStatusMessage({
        type: 'success',
        text: `Study material published cleanly${notified > 0 ? ` and ${notified} student(s) notified` : ''}.`,
      });
      setMaterialTitle('');
      setDescription('');
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      await loadNotesContext(selectedAssignmentId);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err?.response?.data?.detail || err?.message || 'Unable to publish study material.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleDeleteNote = async (noteId) => {
    if (!window.confirm('Delete this uploaded study material permanently?')) return;
    try {
      setDeletingId(noteId);
      await subjectTeacherService.deleteCourseNote(noteId);
      setStatusMessage({ type: 'success', text: 'Study material deleted.' });
      await loadNotesContext(selectedAssignmentId);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to delete study material.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleTabClick = (tab) => {
    if (tab.key === 'NOTES' || tab.key === 'STUDY_MATERIALS') return;
    navigate(tab.route, {
      state: {
        section: tab.key,
        yearNumber: selectedYear,
        semesterNumber: selectedSemester,
        assignmentId: activeSubject?.assignment_id || selectedAssignmentId,
        subject: activeSubject,
      },
    });
  };

  if (loadingOptions) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-600 text-xs font-semibold">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading course notes...</span>
      </div>
    );
  }

  if (optionsError) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 p-4 text-center space-y-2 max-w-md mx-auto my-6">
        <p className="text-xs font-bold text-rose-700">{optionsError}</p>
        <button
          type="button"
          onClick={loadSubjectOptions}
          className="px-3.5 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="bg-[#eef1f5] -m-3.5 sm:-m-4 p-2.5 sm:p-3.5 space-y-2.5 text-slate-800">
      {/* Compact Single-Row Filter + Subject Header */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/subject-teacher/classes')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-[#085447] shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                  {activeSubject?.subject_name || 'Select Subject'}
                </span>
                {activeSubject?.subject_code && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                    {activeSubject.subject_code}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-500 truncate">
                {activeSubject
                  ? `${activeSubject.class_name || ''} · ${activeSubject.semester_label || ''}`
                  : 'Year, Semester & Subject'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 lg:w-[460px] shrink-0">
          <select
            value={selectedYear}
            onChange={(e) => handleYearChange(e.target.value)}
            aria-label="Select Year"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Year</option>
            {years.map((y) => (
              <option key={y.year_number} value={String(y.year_number)}>
                {y.label || `Year ${y.year_number}`}
              </option>
            ))}
          </select>

          <select
            value={selectedSemester}
            disabled={!selectedYear}
            onChange={(e) => handleSemesterChange(e.target.value)}
            aria-label="Select Semester"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 disabled:opacity-50 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Semester</option>
            {availableSemesters.map((sem) => (
              <option key={sem.semester_number} value={String(sem.semester_number)}>
                {sem.label || `Sem ${sem.semester_number}`}
              </option>
            ))}
          </select>

          <select
            value={selectedAssignmentId}
            disabled={!selectedSemester}
            onChange={(e) => setSelectedAssignmentId(e.target.value)}
            aria-label="Select Subject"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 disabled:opacity-50 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Subject</option>
            {availableSubjects.map((sub) => (
              <option key={sub.assignment_id} value={String(sub.assignment_id)}>
                {sub.subject_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Slim Sub-Navigation + Stats */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.key === 'NOTES';
            const tabLabel =
              (isMbaPg || isMcaPg) && tab.key === 'INTERNAL_MARKS'
                ? 'CA Marks'
                : (isMbaPg || isMcaPg) && tab.key === 'UNIVERSITY_PRACTICAL'
                ? 'ESA Marks'
                : tab.label;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleTabClick(tab)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                  isActive
                    ? 'bg-[#085447] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{tabLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden sm:flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]">
          <span className="inline-flex items-center gap-1 text-slate-600">
            <Users className="w-3 h-3 text-slate-400" />
            <strong className="text-slate-900">{roster.length}</strong>
          </span>
          <span className="text-slate-300">|</span>
          <span className="inline-flex items-center gap-1 text-slate-600">
            <Clock className="w-3 h-3 text-slate-400" />
            <strong className="text-slate-900">{weeklyHoursText}</strong>
          </span>
          <span className="text-slate-300">|</span>
          <span className="inline-flex items-center gap-1 text-slate-600">
            <BarChart3 className="w-3 h-3 text-slate-400" />
            <strong className="text-slate-900">{overallAttendanceText}</strong>
          </span>
        </div>
      </div>

      {statusMessage?.text && (
        <div
          className={`px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 ${
            statusMessage.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {statusMessage.type === 'error' ? (
              <X className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage({ type: '', text: '' })}
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {years.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs font-semibold text-amber-900">
          {inactiveNotice || 'No active semesters have been enabled by System Admin for your assigned subjects yet.'}
        </div>
      )}

      {/* Compact Upload Notes & Study Materials Form */}
      <form
        onSubmit={handlePublishAndNotify}
        className="bg-white rounded-xl border border-slate-200/85 p-3.5 sm:p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-[#085447]" />
            <h2 className="text-xs font-extrabold text-slate-900">
              Upload Notes &amp; Study Materials
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={publishing}
              onClick={handleDiscard}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3 h-3 text-slate-500" />
              <span>Discard</span>
            </button>

            <button
              type="submit"
              disabled={publishing || !selectedAssignmentId}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Send className="w-3 h-3" />
              )}
              <span>{publishing ? 'Publishing...' : 'Publish & Notify Students'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <label className="md:col-span-2 text-[11px] font-bold text-slate-700">
            Material Title
          </label>
          <div className="md:col-span-10">
            <input
              type="text"
              value={materialTitle}
              onChange={(e) => setMaterialTitle(e.target.value)}
              placeholder="e.g., Unit 2: Functions and Modules"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <label className="md:col-span-2 text-[11px] font-bold text-slate-700">
            Topic / Category
          </label>
          <div className="md:col-span-10 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {TOPIC_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={referenceType}
              onChange={(e) => setReferenceType(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {REFERENCE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start">
          <label className="md:col-span-2 text-[11px] font-bold text-slate-700 pt-1.5">
            Description
          </label>
          <div className="md:col-span-10">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide reading instructions..."
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start">
          <label className="md:col-span-2 text-[11px] font-bold text-slate-700 pt-1.5">
            Upload File
          </label>
          <div className="md:col-span-10 space-y-2">
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer?.files?.[0];
                if (dropped) handleFileSelection(dropped);
              }}
              className={`rounded-xl border-2 border-dashed px-4 py-3.5 text-center transition cursor-pointer ${
                isDragging
                  ? 'border-[#085447] bg-teal-50/40'
                  : 'border-slate-300 bg-slate-50/50 hover:bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.ppt,.pptx,.doc,.docx,.zip,.png,.jpg,.jpeg"
                onChange={(e) => handleFileSelection(e.target.files?.[0])}
                className="hidden"
              />
              <div className="flex items-center justify-center gap-2">
                <Upload className="w-4 h-4 text-slate-500" />
                <span className="text-xs font-bold text-slate-800">
                  Click to upload or drag and drop
                </span>
                <span className="text-[11px] text-slate-500">
                  (PDF, PPT, DOCX or ZIP up to 25MB)
                </span>
              </div>
            </div>

            {selectedFile && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <span className="font-bold text-slate-900 truncate">
                  {selectedFile.name} ({formatBytes(selectedFile.size)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="p-0.5 rounded hover:bg-slate-200/70 text-slate-500 cursor-pointer shrink-0"
                  aria-label="Remove file"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Published Materials List */}
      {!loadingMeta && existingNotes.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200/85 overflow-hidden">
          <div className="px-3.5 py-2 border-b border-slate-100">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
              Published Materials ({existingNotes.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {existingNotes.map((note, idx) => (
              <div
                key={note.id || idx}
                className="px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70"
              >
                <div>
                  <p className="font-bold text-slate-900">{note.title || note.material_title}</p>
                  <p className="text-[10.5px] text-slate-500">
                    {[note.topic || note.module, note.category, note.reference_type, note.uploaded_at, note.file_size_display]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {note.file_url && (
                    <a
                      href={note.file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-[#085447] hover:bg-teal-50/50"
                    >
                      View / Download
                    </a>
                  )}
                  {note.is_mine && (
                    <button
                      type="button"
                      disabled={deletingId === note.id}
                      onClick={() => handleDeleteNote(note.id)}
                      className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                      title="Delete material"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}