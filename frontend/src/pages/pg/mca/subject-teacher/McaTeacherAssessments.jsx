import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  Save,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';
import McaSubjectResultModal from './McaSubjectResultModal';
import McaSemesterMemorandum from '../student/McaSemesterMemorandum';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'CA_MARKS', label: 'CA Marks', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'ESA_MARKS', label: 'ESA Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

const ASSIGNMENT_CRITERIA = [
  'Module 1 & 2 Written Assignment',
  'Lab Record / Coding Practical',
  'Case Study / Seminar Presentation',
  'Mini Project Milestone',
];

const SUBMISSION_OPTIONS = ['Pending', 'Submitted', 'Late'];

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

/**
 * Isolated PG MCA Subject Teacher Assignments & Model Exam Marks Entry:
 *   - Supports kind="ASSIGNMENT" and kind="MODEL_EXAM"
 *   - Full enrolled PG MCA cohort roster (no truncation)
 *   - Editable marks, Present/Absent (non-wiping) toggle, Submission status, Remarks
 *   - Row "View" opens assessment details modal + quick link to Subject Marks / Memorandum
 */
export default function McaTeacherAssessments({
  kind = 'ASSIGNMENT',
  years = [],
  semesters = [],
  subjects = [],
  selectedYear = '',
  selectedSemester = '',
  selectedAssignmentId = '',
  activeSubject = null,
  onYearChange,
  onSemesterChange,
  onSubjectChange,
}) {
  const navigate = useNavigate();
  const normalizedKind = String(kind || 'ASSIGNMENT').toUpperCase() === 'MODEL_EXAM'
    ? 'MODEL_EXAM'
    : 'ASSIGNMENT';
  const isModelExam = normalizedKind === 'MODEL_EXAM';

  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [savingMode, setSavingMode] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [payload, setPayload] = useState(null);

  const [title, setTitle] = useState(isModelExam ? 'MCA Model Exam' : 'MCA Assignment 1');
  const [criteria, setCriteria] = useState(ASSIGNMENT_CRITERIA[0]);
  const [assessmentDate, setAssessmentDate] = useState('');
  const [maxMarks, setMaxMarks] = useState(isModelExam ? 50 : 20);
  const [rowsByStudent, setRowsByStudent] = useState({});
  const [searchQuery, setSearchQuery] = useState('');

  const [detailRow, setDetailRow] = useState(null);
  const [subjectModalStudentId, setSubjectModalStudentId] = useState(null);
  const [memoStudentId, setMemoStudentId] = useState(null);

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

  const triggerReload = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        if (!selectedAssignmentId) {
          setPayload(null);
          setRowsByStudent({});
          setLoading(false);
          return null;
        }
        setLoading(true);
        setError('');
        return mcaBasketService.getAssessments({
          assignment_id: selectedAssignmentId,
          kind: normalizedKind,
        });
      })
      .then((data) => {
        if (!active || !data) return;
        setPayload(data || null);
        const meta = data?.meta || {};
        setTitle(
          meta.title || (isModelExam ? 'MCA Model Exam' : 'MCA Assignment 1')
        );
        setCriteria(meta.criteria || ASSIGNMENT_CRITERIA[0]);
        setAssessmentDate(meta.assessment_date || '');
        setMaxMarks(
          meta.max_marks !== undefined && meta.max_marks !== null
            ? Number(meta.max_marks)
            : isModelExam
            ? 50
            : 20
        );

        const next = {};
        (data?.students || []).forEach((s) => {
          next[String(s.student_id)] = {
            ...s,
            marks_obtained:
              s.marks_obtained !== null && s.marks_obtained !== undefined
                ? String(s.marks_obtained)
                : '',
            submission_status: s.submission_status || 'Pending',
            is_absent: Boolean(s.is_absent),
            remarks: s.remarks || '',
          };
        });
        setRowsByStudent(next);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            `Unable to load PG MCA ${isModelExam ? 'Model Exam' : 'Assignments'}.`
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedAssignmentId, normalizedKind, isModelExam, reloadTick]);

  const permissions = payload?.permissions || {};
  const canEdit = Boolean(permissions.can_edit_marks);
  const effMax = Math.max(1, Number(maxMarks) || (isModelExam ? 50 : 20));

  const updateRowField = (studentId, patch) => {
    const key = String(studentId);
    setRowsByStudent((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        ...patch,
      },
    }));
  };

  const rowsList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const all = Object.values(rowsByStudent);
    if (!q) return all;
    return all.filter((r) => {
      const name = String(r.student_name || '').toLowerCase();
      const roll = String(r.roll_number || '').toLowerCase();
      const adm = String(r.admission_number || '').toLowerCase();
      const reg = String(r.register_number || '').toLowerCase();
      return name.includes(q) || roll.includes(q) || adm.includes(q) || reg.includes(q);
    });
  }, [rowsByStudent, searchQuery]);

  const summaryStats = useMemo(() => {
    const all = Object.values(rowsByStudent);
    const total = all.length;
    const submittedCount = all.filter((r) => r.status === 'SUBMITTED').length;
    const absentCount = all.filter((r) => Boolean(r.is_absent)).length;
    const scored = all
      .filter((r) => !r.is_absent && r.marks_obtained !== '' && r.marks_obtained !== null)
      .map((r) => Number(r.marks_obtained))
      .filter((n) => !Number.isNaN(n));
    const avgPct =
      scored.length > 0 && effMax > 0
        ? Math.round((scored.reduce((a, b) => a + b, 0) / scored.length / effMax) * 100)
        : null;
    return { total, submittedCount, absentCount, avgPct };
  }, [rowsByStudent, effMax]);

  const handleSave = async (targetStatus) => {
    if (!canEdit || !selectedAssignmentId) return;
    setNotice(null);

    if (Number.isNaN(Number(maxMarks)) || Number(maxMarks) <= 0) {
      setNotice({
        type: 'error',
        text: 'Maximum marks must be a positive number.',
      });
      return;
    }

    const allRows = Object.values(rowsByStudent);
    if (!allRows.length) return;

    for (const r of allRows) {
      if (!r.is_absent && r.marks_obtained !== '' && r.marks_obtained !== null) {
        const val = Number(r.marks_obtained);
        if (Number.isNaN(val) || val < 0 || val > effMax) {
          setNotice({
            type: 'error',
            text: `Invalid marks for ${r.student_name}: enter between 0 and ${effMax}.`,
          });
          return;
        }
      }
    }

    try {
      setSavingMode(targetStatus);
      const entries = allRows.map((r) => {
        const item = {
          student_id: r.student_id,
          is_absent: Boolean(r.is_absent),
          preserve_when_absent: Boolean(r.is_absent),
          submission_status: r.submission_status || 'Pending',
          remarks: r.remarks || '',
        };
        if (!r.is_absent) {
          item.marks_obtained = r.marks_obtained === '' ? null : Number(r.marks_obtained);
        }
        return item;
      });

      const res = await mcaBasketService.saveAssessments({
        assignment_id: selectedAssignmentId,
        semester: payload?.semester || selectedSemester || undefined,
        kind: normalizedKind,
        status: targetStatus,
        title: title.trim() || (isModelExam ? 'MCA Model Exam' : 'MCA Assignment 1'),
        criteria: isModelExam ? '' : criteria.trim(),
        assessment_date: assessmentDate || null,
        max_marks: effMax,
        entries,
      });

      setNotice({
        type: 'success',
        text:
          res?.detail ||
          (targetStatus === 'SUBMITTED'
            ? `PG MCA ${isModelExam ? 'Model Exam' : 'Assignment'} marks submitted and synced.`
            : `PG MCA ${isModelExam ? 'Model Exam' : 'Assignment'} marks saved as draft.`),
      });
      await triggerReload();
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err?.response?.data?.detail ||
          err?.response?.data?.entries ||
          err?.message ||
          `Failed to save PG MCA ${isModelExam ? 'Model Exam' : 'Assignment'} marks.`,
      });
    } finally {
      setSavingMode(null);
    }
  };

  const handleClearAll = async () => {
    if (!canEdit || !selectedAssignmentId) return;
    if (
      !window.confirm(
        `Clear all saved PG MCA ${isModelExam ? 'Model Exam' : 'Assignment'} marks for this subject?`
      )
    ) {
      return;
    }
    try {
      setClearing(true);
      setNotice(null);
      const res = await mcaBasketService.clearAssessments({
        assignment_id: selectedAssignmentId,
        kind: normalizedKind,
      });
      setNotice({
        type: 'success',
        text: res?.detail || 'Marks cleared.',
      });
      await triggerReload();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err?.response?.data?.detail || err?.message || 'Failed to clear marks.',
      });
    } finally {
      setClearing(false);
    }
  };

  const activeNavKey = isModelExam ? 'MODEL_EXAM' : 'ASSIGNMENTS';
  const subjectTitle = payload?.subject?.name || activeSubject?.subject_name || 'MCA Assessment';
  const subjectCode = payload?.subject?.code || activeSubject?.subject_code || '';

  return (
    <div className="space-y-4">
      {/* Top Context Filters + Sub Navigation */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/subject-teacher/classes')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#085447]" />
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900">
                  {subjectTitle}
                </h1>
                {subjectCode && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {subjectCode}
                  </span>
                )}
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                  PG MCA · {isModelExam ? 'Model Exam' : 'Assignments'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {payload?.class_name || activeSubject?.class_name || ''} · Semester{' '}
                {payload?.semester || selectedSemester || '—'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 w-full sm:w-auto sm:min-w-[420px]">
            <select
              value={String(selectedYear || '')}
              onChange={(e) => onYearChange && onYearChange(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
            >
              <option value="">Year</option>
              {years.map((y) => {
                const yrVal = typeof y === 'object' ? y.year_number : y;
                const yrLabel =
                  typeof y === 'object' ? y.label || `Year ${yrVal}` : `Year ${yrVal}`;
                return (
                  <option key={String(yrVal)} value={String(yrVal)}>
                    {yrLabel}
                  </option>
                );
              })}
            </select>

            <select
              value={String(selectedSemester || '')}
              onChange={(e) => onSemesterChange && onSemesterChange(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
            >
              <option value="">Semester</option>
              {availableSemesters.map((s) => {
                const sNum = typeof s === 'object' ? s.semester_number : s;
                const sLabel =
                  typeof s === 'object' ? s.label || `Sem ${sNum}` : `Sem ${sNum}`;
                return (
                  <option key={String(sNum)} value={String(sNum)}>
                    {sLabel}
                  </option>
                );
              })}
            </select>

            <select
              value={String(selectedAssignmentId || '')}
              onChange={(e) => onSubjectChange && onSubjectChange(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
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

        {/* Sub-nav preserving Subject Teacher workflow */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-1 overflow-x-auto">
            {SUB_NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = tab.key === activeNavKey;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() =>
                    navigate(tab.route, {
                      state: {
                        assignmentId: selectedAssignmentId,
                        yearNumber: selectedYear,
                        semesterNumber: selectedSemester,
                        subject: activeSubject,
                      },
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                    isActive
                      ? 'bg-[#085447] text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {rowsList.length > 0 && (
            <button
              type="button"
              onClick={() => setMemoStudentId(String(rowsList[0].student_id))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#085447]/30 bg-teal-50 text-[#085447] text-xs font-bold hover:bg-teal-100 transition"
            >
              <Award className="w-3.5 h-3.5" />
              View Result Sheet
            </button>
          )}
        </div>
      </div>

      {/* Assessment Metadata + Stats */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4 space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {isModelExam ? 'Exam Title' : 'Assignment Topic / Title'}
          </label>
          <input
            type="text"
            disabled={!canEdit}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={isModelExam ? 'e.g. MCA Model Exam S1' : 'e.g. Assignment 1'}
            className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
          />
        </div>

        {!isModelExam && (
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Evaluation Criteria
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={criteria}
              onChange={(e) => setCriteria(e.target.value)}
              placeholder="e.g. Written + Viva"
              className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
            />
          </div>
        )}

        <div className={isModelExam ? 'md:col-span-3 space-y-1' : 'md:col-span-2 space-y-1'}>
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
            <Calendar className="w-3 h-3" />
            Date
          </label>
          <input
            type="date"
            disabled={!canEdit}
            value={assessmentDate}
            onChange={(e) => setAssessmentDate(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
          />
        </div>

        <div className="md:col-span-2 space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Max Marks
          </label>
          <input
            type="number"
            min="1"
            max="200"
            disabled={!canEdit}
            value={maxMarks}
            onChange={(e) => setMaxMarks(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-900 disabled:bg-slate-100"
          />
        </div>

        <div className={isModelExam ? 'md:col-span-3 flex flex-wrap items-center justify-end gap-1.5' : 'md:col-span-1 flex items-center justify-end'}>
          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-[11px] font-bold text-slate-700">
            {summaryStats.total} Students
            {summaryStats.avgPct !== null ? ` · Avg ${summaryStats.avgPct}%` : ''}
          </span>
        </div>
      </div>

      {/* Notices */}
      {!loading && !canEdit && permissions.read_only_reason && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800 flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>{permissions.read_only_reason}</span>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${
            notice.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 flex flex-col items-center gap-2 text-xs font-semibold text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          Loading PG MCA {isModelExam ? 'Model Exam' : 'Assignments'}...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-6 text-center space-y-2">
          <p className="text-xs font-bold text-rose-700">{error}</p>
          <button
            type="button"
            onClick={triggerReload}
            className="px-4 py-1.5 rounded-xl bg-[#085447] text-white text-xs font-bold"
          >
            Retry
          </button>
        </div>
      ) : rowsList.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          No enrolled PG MCA students found for this subject.
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="p-3 sm:px-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search student name or roll no..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={clearing || Boolean(savingMode)}
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-white text-rose-700 text-xs font-bold hover:bg-rose-50 disabled:opacity-50 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
                <button
                  type="button"
                  disabled={Boolean(savingMode)}
                  onClick={() => handleSave('DRAFT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50 disabled:opacity-50 transition"
                >
                  {savingMode === 'DRAFT' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={Boolean(savingMode)}
                  onClick={() => handleSave('SUBMITTED')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] text-white text-xs font-bold hover:bg-[#064238] disabled:opacity-50 transition"
                >
                  {savingMode === 'SUBMITTED' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Submit Marks
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-4 font-bold">Student</th>
                  {!isModelExam && (
                    <th className="py-2.5 px-3 font-bold text-center">Submission</th>
                  )}
                  <th className="py-2.5 px-3 font-bold text-center">
                    Marks ({effMax})
                  </th>
                  <th className="py-2.5 px-3 font-bold text-center">Absent</th>
                  <th className="py-2.5 px-3 font-bold text-center">%</th>
                  <th className="py-2.5 px-3 font-bold">Remarks</th>
                  <th className="py-2.5 px-3 font-bold text-center">Status</th>
                  <th className="py-2.5 px-4 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rowsList.map((r) => {
                  const sid = String(r.student_id);
                  const hasScore =
                    !r.is_absent &&
                    r.marks_obtained !== '' &&
                    r.marks_obtained !== null &&
                    !Number.isNaN(Number(r.marks_obtained));
                  const pct =
                    hasScore && effMax > 0
                      ? ((Number(r.marks_obtained) / effMax) * 100).toFixed(1)
                      : null;

                  return (
                    <tr key={sid} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <p className="font-bold text-slate-900">{r.student_name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {r.roll_number || r.admission_number || r.register_number}
                        </p>
                      </td>

                      {!isModelExam && (
                        <td className="py-2.5 px-3 text-center">
                          <select
                            disabled={!canEdit}
                            value={r.submission_status || 'Pending'}
                            onChange={(e) =>
                              updateRowField(sid, { submission_status: e.target.value })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 disabled:bg-slate-100"
                          >
                            {SUBMISSION_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}

                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max={effMax}
                          disabled={!canEdit || Boolean(r.is_absent)}
                          value={r.marks_obtained ?? ''}
                          onChange={(e) =>
                            updateRowField(sid, { marks_obtained: e.target.value })
                          }
                          placeholder={r.is_absent ? 'Ab' : `0-${effMax}`}
                          className="w-24 text-center rounded-xl border border-slate-200 px-2 py-1 text-xs font-bold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>

                      <td className="py-2.5 px-3 text-center">
                        <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={Boolean(r.is_absent)}
                            onChange={(e) =>
                              updateRowField(sid, { is_absent: e.target.checked })
                            }
                          />
                          Ab
                        </label>
                      </td>

                      <td className="py-2.5 px-3 text-center font-bold text-slate-800">
                        {r.is_absent ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                            Absent
                          </span>
                        ) : pct !== null ? (
                          `${pct}%`
                        ) : (
                          '—'
                        )}
                      </td>

                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={r.remarks ?? ''}
                          onChange={(e) =>
                            updateRowField(sid, { remarks: e.target.value })
                          }
                          placeholder="Optional note"
                          className="w-40 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 disabled:bg-slate-100"
                        />
                      </td>

                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10.5px] font-bold ${
                            r.status === 'SUBMITTED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {r.status === 'SUBMITTED' ? 'Submitted' : 'Draft'}
                        </span>
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailRow(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 transition"
                          >
                            <Eye className="w-3 h-3 text-[#085447]" />
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubjectModalStudentId(sid)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-teal-200 bg-teal-50/70 text-[11px] font-bold text-[#085447] hover:bg-teal-100 transition"
                          >
                            Marks
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assessment Row View Modal */}
      {detailRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDetailRow(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#085447] text-white px-5 py-3.5 flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-teal-100 font-bold">
                  PG MCA · {isModelExam ? 'Model Exam' : 'Assignment'} Record
                </p>
                <h3 className="text-sm font-extrabold">{detailRow.student_name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="p-1 rounded-lg hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                <div>
                  <p className="text-[10.5px] text-slate-500 font-semibold">Subject</p>
                  <p className="font-bold text-slate-900">
                    {subjectCode ? `${subjectCode} · ` : ''}
                    {subjectTitle}
                  </p>
                </div>
                <div>
                  <p className="text-[10.5px] text-slate-500 font-semibold">Roll / Reg No.</p>
                  <p className="font-mono font-bold text-slate-800">
                    {detailRow.roll_number || detailRow.register_number || detailRow.admission_number || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[10.5px] text-slate-500 font-semibold">
                    {isModelExam ? 'Exam Title' : 'Assignment Title'}
                  </p>
                  <p className="font-bold text-slate-900">{title || '—'}</p>
                </div>
                <div>
                  <p className="text-[10.5px] text-slate-500 font-semibold">Marks Awarded</p>
                  <p className="font-extrabold text-[#085447]">
                    {detailRow.is_absent
                      ? 'Absent (Ab)'
                      : `${fmtNum(detailRow.marks_obtained)} / ${effMax}`}
                  </p>
                </div>
                {!isModelExam && (
                  <div>
                    <p className="text-[10.5px] text-slate-500 font-semibold">Submission Status</p>
                    <p className="font-bold text-slate-800">
                      {detailRow.submission_status || 'Pending'}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-[10.5px] text-slate-500 font-semibold">Record Status</p>
                  <p className="font-bold text-slate-800">
                    {detailRow.status === 'SUBMITTED' ? 'Submitted' : 'Draft'}
                  </p>
                </div>
              </div>
              {detailRow.remarks && (
                <div className="rounded-xl border border-slate-200 p-3">
                  <p className="text-[10.5px] text-slate-500 font-semibold mb-0.5">Remarks</p>
                  <p className="text-slate-800">{detailRow.remarks}</p>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const targetSid = String(detailRow.student_id);
                    setDetailRow(null);
                    setSubjectModalStudentId(targetSid);
                  }}
                  className="px-3.5 py-1.5 rounded-xl border border-[#085447]/30 bg-teal-50 text-[#085447] font-bold"
                >
                  Open CA / ESA Marks
                </button>
                <button
                  type="button"
                  onClick={() => setDetailRow(null)}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-900 text-white font-bold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compact Subject-Only View Marks Modal */}
      {subjectModalStudentId && (
        <McaSubjectResultModal
          assignmentId={selectedAssignmentId}
          activeSubject={activeSubject}
          initialStudentId={subjectModalStudentId}
          onClose={() => setSubjectModalStudentId(null)}
        />
      )}

      {/* Full Semester Grade Memorandum Modal */}
      {memoStudentId && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs overflow-y-auto p-4 sm:p-6"
          onClick={() => setMemoStudentId(null)}
        >
          <div
            className="max-w-5xl mx-auto rounded-2xl bg-slate-50 border border-slate-200 shadow-2xl p-4 sm:p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            {Object.keys(rowsByStudent).length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 print:hidden">
                <label className="text-xs font-bold text-slate-600">
                  Viewing Student Memorandum:
                </label>
                <select
                  value={memoStudentId}
                  onChange={(e) => setMemoStudentId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800"
                >
                  {Object.values(rowsByStudent).map((r) => (
                    <option key={r.student_id} value={String(r.student_id)}>
                      {r.student_name} {r.roll_number ? `(${r.roll_number})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <McaSemesterMemorandum
              studentId={memoStudentId}
              initialSemester={payload?.semester || selectedSemester || 1}
              scope="subject_teacher"
              onClose={() => setMemoStudentId(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
