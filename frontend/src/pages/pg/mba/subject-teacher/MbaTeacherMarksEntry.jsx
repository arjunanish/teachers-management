import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  BookOpen,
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
  ShieldCheck,
  Unlock,
  Users,
  AlertTriangle,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import { evaluateMbaPaper, canClearS4ProjectViva } from '../../shared/mbaMarkScheme';
import MbaSubjectResultModal from './MbaSubjectResultModal';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'CA_MARKS', label: 'CA Marks', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'ESA_MARKS', label: 'ESA Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

const EVALUATION_LABELS = {
  STANDARD_100: 'Standard (CA 25 + ESA 75)',
  MOOC_PASS_ONLY: 'MOOC (Pass Only · Excluded from Totals)',
  INTERNSHIP_100: 'Internship (CA 25 + ESA 75 = 100)',
  PROJECT_VIVA: 'S4 Project & Viva (Total ≥ 50 · MOOC Locked)',
};

const MOOC_TOGGLE_OPTIONS = [
  { value: 'PASSED', label: 'Passed', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'FAILED', label: 'Fail', activeCls: 'bg-rose-600 text-white border-rose-600' },
  { value: 'PENDING', label: 'Pending', activeCls: 'bg-amber-500 text-white border-amber-500' },
];

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

/**
 * Isolated PG MBA Subject Teacher Marks Grid with strict CA / ESA tab separation:
 *   - CA Tab (mode="CA"): CA Marks (Max 25), Draft/Published status, Row View.
 *   - ESA Tab (mode="ESA"): CA (25), ESA (75), Total (100), Pass/Fail (>=50 & ESA>=38),
 *     Save Draft, Submit ESA Marks, and View Result Sheet.
 *   - MOOC rows (MBA MOC1 / MOC2): Pass / Fail / Pending toggle instead of numeric CA/ESA.
 *   - View Result Sheet / Row View opens a compact SUBJECT-ONLY modal for that student.
 */
export default function MbaTeacherMarksEntry({
  mode = 'CA',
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
  const entryMode = String(mode || 'CA').toUpperCase() === 'ESA' ? 'ESA' : 'CA';

  const [loading, setLoading] = useState(true);
  const [savingMode, setSavingMode] = useState(null);
  const [clearingStudentId, setClearingStudentId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [payload, setPayload] = useState(null);
  const [rowsByStudent, setRowsByStudent] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [resultModalStudentId, setResultModalStudentId] = useState(null);

  const loadMarks = useCallback(async () => {
    if (!selectedAssignmentId) {
      setPayload(null);
      setRowsByStudent({});
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const res = await mbaBasketService.getSubjectMarks({
        assignment_id: selectedAssignmentId,
      });
      setPayload(res);
      const nextMap = {};
      (res?.roster || []).forEach((row) => {
        nextMap[row.student_id] = {
          ca_marks: row.ca_marks ?? '',
          ese_marks: row.ese_marks ?? '',
          mooc_status: row.mooc_status || 'PENDING',
          is_absent: Boolean(row.is_absent),
          s4_project_cleared: Boolean(row.s4_project_cleared),
          status: row.status || 'DRAFT',
        };
      });
      setRowsByStudent(nextMap);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Failed to load PG MBA marks grid.'
      );
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [selectedAssignmentId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      return loadMarks();
    });
    return () => {
      active = false;
    };
  }, [loadMarks]);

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

  const evaluationType =
    payload?.evaluation_type || activeSubject?.evaluation_type || 'STANDARD_100';
  const isMooc = evaluationType === 'MOOC_PASS_ONLY';
  const isProject = evaluationType === 'PROJECT_VIVA';
  const canEdit = Boolean(payload?.can_edit_marks);
  const roster = useMemo(
    () => (Array.isArray(payload?.roster) ? payload.roster : []),
    [payload]
  );

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (st) =>
        (st.student_name || '').toLowerCase().includes(q) ||
        String(st.roll_number || '').toLowerCase().includes(q) ||
        String(st.admission_number || '').toLowerCase().includes(q)
    );
  }, [roster, searchQuery]);

  const mergedModalRoster = useMemo(
    () =>
      roster.map((st) => {
        const r = rowsByStudent[st.student_id] || {};
        return {
          ...st,
          evaluation_type: evaluationType,
          ca_marks: r.ca_marks ?? st.ca_marks,
          ese_marks: r.ese_marks ?? st.ese_marks,
          mooc_status: r.mooc_status ?? st.mooc_status,
          is_absent: Boolean(r.is_absent ?? st.is_absent),
          status: r.status ?? st.status,
        };
      }),
    [roster, rowsByStudent, evaluationType]
  );

  const updateRowField = (studentId, patch) => {
    setNotice(null);
    setRowsByStudent((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        ...patch,
      },
    }));
  };

  const handleNumericChange = (studentId, field, rawVal, maxAllowed) => {
    if (rawVal === '') {
      updateRowField(studentId, { [field]: '' });
      return;
    }
    const num = Number(rawVal);
    if (Number.isNaN(num) || num < 0) return;
    if (num > maxAllowed) {
      setNotice({
        type: 'error',
        text: `${field === 'ca_marks' ? 'CA' : 'ESA'} marks cannot exceed ${maxAllowed}.`,
      });
      return;
    }
    updateRowField(studentId, { [field]: rawVal });
  };

  const handleSave = async (actionMode) => {
    if (!canEdit || !selectedAssignmentId) return;
    try {
      setSavingMode(actionMode);
      setNotice(null);

      const marksPayload = roster.map((st) => {
        const row = rowsByStudent[st.student_id] || {};
        if (isMooc) {
          return {
            student_id: st.student_id,
            mooc_status: row.mooc_status || 'PENDING',
          };
        }
        if (entryMode === 'CA') {
          return {
            student_id: st.student_id,
            ca_marks: row.ca_marks === '' ? null : Number(row.ca_marks),
          };
        }
        return {
          student_id: st.student_id,
          ese_marks: row.ese_marks === '' ? null : Number(row.ese_marks),
          is_absent: Boolean(row.is_absent),
          s4_project_cleared: Boolean(row.s4_project_cleared),
        };
      });

      const res = await mbaBasketService.saveSubjectMarks({
        assignment_id: Number(selectedAssignmentId),
        entry_mode: isMooc ? 'ALL' : entryMode,
        action: actionMode,
        marks: marksPayload,
      });

      const labelPrefix = isMooc ? 'MOOC status' : `${entryMode} marks`;
      setNotice({
        type: 'success',
        text:
          actionMode === 'DRAFT'
            ? `Saved ${labelPrefix} draft for ${res?.saved_count ?? marksPayload.length} students.`
            : `Published ${labelPrefix} for ${res?.saved_count ?? marksPayload.length} students.`,
      });
      await loadMarks();
    } catch (err) {
      const errData = err?.response?.data;
      setNotice({
        type: 'error',
        text:
          errData?.warning ||
          errData?.detail ||
          (typeof errData === 'object' ? Object.values(errData).flat().join(' ') : '') ||
          err?.message ||
          `Failed to save PG MBA ${entryMode} marks.`,
      });
    } finally {
      setSavingMode(null);
    }
  };

  const handleClearProject = async (st) => {
    if (!canEdit) return;
    try {
      setClearingStudentId(st.student_id);
      setNotice(null);
      await mbaBasketService.clearS4Project({
        student_id: st.student_id,
        subject_id: payload?.subject?.id || activeSubject?.subject_id,
        clear: true,
      });
      setNotice({
        type: 'success',
        text: `Semester 4 Project & Viva cleared for ${st.student_name}.`,
      });
      await loadMarks();
    } catch (err) {
      const errData = err?.response?.data;
      setNotice({
        type: 'error',
        text:
          errData?.warning ||
          errData?.detail ||
          err?.message ||
          'Project & Viva clearance locked.',
      });
    } finally {
      setClearingStudentId(null);
    }
  };

  const handleTabClick = (tab) => {
    if ((entryMode === 'CA' && tab.key === 'CA_MARKS') || (entryMode === 'ESA' && tab.key === 'ESA_MARKS')) {
      return;
    }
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

  const activeTabKey = entryMode === 'ESA' ? 'ESA_MARKS' : 'CA_MARKS';

  return (
    <div className="bg-[#eef1f5] -m-3.5 sm:-m-4 p-2.5 sm:p-3.5 space-y-2.5 text-slate-800">
      {/* Header Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => navigate('/subject-teacher/classes')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2 min-w-0 flex-1">
            <BookOpen className="w-4 h-4 text-[#085447] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                  {activeSubject?.subject_name || payload?.subject?.name || 'PG MBA Subject'}
                </span>
                {(activeSubject?.subject_code || payload?.subject?.code) && (
                  <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600 whitespace-nowrap shrink-0 leading-normal">
                    {activeSubject?.subject_code || payload?.subject?.code}
                  </span>
                )}
                <span className="inline-flex items-center text-[10px] font-black px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 whitespace-nowrap shrink-0 leading-normal">
                  PG MBA · {EVALUATION_LABELS[evaluationType] || evaluationType}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 truncate mt-0.5">
                {payload?.class_name || activeSubject?.class_name || ''} · Semester {payload?.semester || selectedSemester}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 shrink-0">
          <select
            value={selectedYear}
            onChange={(e) => onYearChange && onYearChange(e.target.value)}
            className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 outline-none focus:border-[#085447]"
          >
            {years.map((y) => {
              const isObj = y && typeof y === 'object';
              const yearVal = isObj ? y.year_number : y;
              const yearLabel = isObj ? y.label || `Year ${y.year_number}` : `Year ${y}`;
              return (
                <option key={String(yearVal)} value={String(yearVal ?? '')}>
                  {String(yearLabel)}
                </option>
              );
            })}
          </select>

          <select
            value={selectedSemester}
            onChange={(e) => onSemesterChange && onSemesterChange(e.target.value)}
            className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 outline-none focus:border-[#085447]"
          >
            {availableSemesters.map((s) => {
              const isObj = s && typeof s === 'object';
              const semVal = isObj ? s.semester_number : s;
              const semLabel = isObj
                ? s.label || `Sem ${s.semester_number}`
                : `Sem ${s}`;
              return (
                <option key={String(semVal)} value={String(semVal ?? '')}>
                  {String(semLabel)}
                </option>
              );
            })}
          </select>

          <select
            value={selectedAssignmentId}
            onChange={(e) => onSubjectChange && onSubjectChange(e.target.value)}
            className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 outline-none focus:border-[#085447]"
          >
            {availableSubjects.map((sub) => (
              <option key={sub.assignment_id} value={String(sub.assignment_id)}>
                {sub.subject_code} · {sub.subject_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Separated CA Marks & ESA Marks Sub-Nav Tabs */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-2 py-1.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.key === activeTabKey;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleTabClick(tab)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  active
                    ? 'bg-[#085447] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search student or roll..."
            className="w-full pl-8 pr-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] outline-none focus:border-[#085447]"
          />
        </div>
      </div>

      {payload && !canEdit && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            {activeSubject?.is_primary === false || payload?.is_primary === false
              ? `Co-Teacher View Only — Marks entry for shared MBA subjects is restricted to Primary faculty${
                  activeSubject?.primary_teacher_name ? ` (${activeSubject.primary_teacher_name})` : ''
                }.`
              : 'Read-only view for this PG MBA marks grid.'}
          </span>
        </div>
      )}

      {notice?.text && (
        <div
          className={`rounded-xl border px-3.5 py-2 text-xs font-bold flex items-center gap-2 ${
            notice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {notice.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800">
          {error}
        </div>
      )}

      {/* Main Marks Card */}
      <div className="bg-white rounded-xl border border-slate-200/85 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs sm:text-sm font-black text-slate-900">
              {isMooc
                ? 'MOOC Course Verification (Pass / Fail / Pending)'
                : entryMode === 'CA'
                ? 'CA Marks Entry (Continuous Assessment · Max 25)'
                : isProject
                ? 'ESA Marks Entry — S4 Project & Viva (CA 25 + ESA 75)'
                : 'ESA Marks Entry (CA 25 + ESA 75 = Total 100)'}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isMooc
                ? 'MOOC is pass-only and excluded from numeric CA/ESA totals.'
                : entryMode === 'CA'
                ? 'Enter CA Marks out of 25 and save Draft or Publish without altering ESA.'
                : isProject
                ? 'Pass rule: Total >= 50. Final S4 clearance remains locked until MOOC 1 & MOOC 2 are PASSED.'
                : 'Pass rule: Total >= 50 AND ESA >= 38.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {roster.length > 0 && (
              <button
                type="button"
                onClick={() => setResultModalStudentId(filteredRoster[0]?.student_id || roster[0]?.student_id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-[#085447] cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>View Result Sheet</span>
              </button>
            )}

            {canEdit && roster.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() => handleSave('DRAFT')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {savingMode === 'DRAFT' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() => handleSave('SUBMIT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingMode === 'SUBMIT' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isMooc
                      ? 'Submit MOOC Status'
                      : entryMode === 'CA'
                      ? 'Submit CA Marks'
                      : 'Submit ESA Marks'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
            <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
            <span>Loading PG MBA {entryMode} marks...</span>
          </div>
        ) : filteredRoster.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-400 font-medium">
            No enrolled PG MBA students found for this subject.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[740px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                  <th className="py-2 px-3 w-12">S.No.</th>
                  <th className="py-2 px-3 w-28">Roll / Reg</th>
                  <th className="py-2 px-3">Student Name</th>
                  {isMooc ? (
                    <th className="py-2 px-3 w-60">MOOC Status (Pass / Fail / Pending)</th>
                  ) : entryMode === 'CA' ? (
                    <th className="py-2 px-3 w-36 text-center">CA Marks (Max 25)</th>
                  ) : (
                    <>
                      <th className="py-2 px-3 w-24 text-center">CA (25)</th>
                      <th className="py-2 px-3 w-28 text-center">ESA (75)</th>
                      <th className="py-2 px-2 w-16 text-center">Absent</th>
                      <th className="py-2 px-3 w-24 text-center">Total (100)</th>
                      <th className="py-2 px-3 w-36 text-center">Pass / Fail</th>
                      {isProject && <th className="py-2 px-3 w-40 text-center">S4 MOOC Gate</th>}
                    </>
                  )}
                  <th className="py-2 px-3 w-28 text-center">Status</th>
                  <th className="py-2 px-3 w-24 text-center">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRoster.map((st, idx) => {
                  const row = rowsByStudent[st.student_id] || {};
                  const caVal = row.ca_marks === '' ? null : Number(row.ca_marks);
                  const eseVal = row.is_absent || row.ese_marks === '' ? null : Number(row.ese_marks);
                  const hasEsaScore =
                    eseVal !== null || Boolean(row.is_absent) || (caVal !== null && eseVal !== null);
                  const evalResult = evaluateMbaPaper({
                    evaluationType,
                    caMarks: caVal ?? 0,
                    eseMarks: row.is_absent ? 0 : eseVal ?? 0,
                    moocStatus: row.mooc_status || 'PENDING',
                  });

                  const mc = st.mooc_clearance || {};
                  const projClearState = isProject
                    ? canClearS4ProjectViva({
                        mooc1Status: mc.mooc1_status || 'PENDING',
                        mooc2Status: mc.mooc2_status || 'PENDING',
                        projectPassed: evalResult.passed && !row.is_absent && hasEsaScore,
                      })
                    : null;

                  const recordStatusLabel =
                    row.status === 'SUBMITTED' ? 'Published' : 'Draft';

                  return (
                    <tr key={st.student_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                        {st.roll_number || st.admission_number || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {st.student_name}
                      </td>

                      {isMooc ? (
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center gap-1" role="group" aria-label={`MOOC toggle for ${st.student_name}`}>
                            {MOOC_TOGGLE_OPTIONS.map((opt) => {
                              const active = (row.mooc_status || 'PENDING') === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() =>
                                    updateRowField(st.student_id, { mooc_status: opt.value })
                                  }
                                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                                    active
                                      ? opt.activeCls
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      ) : entryMode === 'CA' ? (
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="number"
                            min={0}
                            max={25}
                            step="0.5"
                            disabled={!canEdit}
                            value={row.ca_marks ?? ''}
                            onChange={(e) =>
                              handleNumericChange(st.student_id, 'ca_marks', e.target.value, 25)
                            }
                            aria-label={`CA marks for ${st.student_name}`}
                            placeholder="0 - 25"
                            className="w-24 px-2 py-1 rounded-lg border border-slate-200 text-center font-mono font-bold outline-none focus:border-[#085447] disabled:bg-slate-100"
                          />
                        </td>
                      ) : (
                        <>
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                            {fmtNum(row.ca_marks)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="number"
                              min={0}
                              max={75}
                              step="0.5"
                              disabled={!canEdit || Boolean(row.is_absent)}
                              value={row.is_absent ? '' : row.ese_marks ?? ''}
                              onChange={(e) =>
                                handleNumericChange(st.student_id, 'ese_marks', e.target.value, 75)
                              }
                              aria-label={`ESA marks for ${st.student_name}`}
                              placeholder={row.is_absent ? 'AB' : '0 - 75'}
                              className="w-24 px-2 py-1 rounded-lg border border-slate-200 text-center font-mono font-bold outline-none focus:border-[#085447] disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={Boolean(row.is_absent)}
                              onChange={(e) =>
                                updateRowField(st.student_id, {
                                  is_absent: e.target.checked,
                                  ...(e.target.checked ? { ese_marks: '' } : {}),
                                })
                              }
                              className="w-4 h-4 accent-[#085447] cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-black text-slate-900">
                            {row.ca_marks !== '' || row.ese_marks !== '' || row.is_absent
                              ? evalResult.total
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {!row.is_absent && row.ese_marks === '' ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10.5px] font-bold">
                                Pending
                              </span>
                            ) : row.is_absent ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
                                Fail (AB)
                              </span>
                            ) : evalResult.passed ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                                Pass
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
                                Fail ({evalResult.reason})
                              </span>
                            )}
                          </td>
                          {isProject && (
                            <td className="py-2.5 px-3 text-center">
                              {mc.mooc_locked ? (
                                <span
                                  title={projClearState?.lockReason}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold"
                                >
                                  <Lock className="w-3 h-3 shrink-0" />
                                  <span>MOOC Locked</span>
                                </span>
                              ) : row.s4_project_cleared || st.s4_project_cleared ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                                  <ShieldCheck className="w-3 h-3 shrink-0" />
                                  <span>Cleared</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    !canEdit ||
                                    !projClearState?.canClear ||
                                    clearingStudentId === st.student_id
                                  }
                                  onClick={() => handleClearProject(st)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#085447] hover:bg-[#064237] text-white text-[10.5px] font-bold disabled:opacity-40 cursor-pointer"
                                >
                                  {clearingStudentId === st.student_id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Unlock className="w-3 h-3" />
                                  )}
                                  <span>Clear Project</span>
                                </button>
                              )}
                            </td>
                          )}
                        </>
                      )}

                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10.5px] font-bold ${
                            recordStatusLabel === 'Published'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {recordStatusLabel}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => setResultModalStudentId(st.student_id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-[10.5px] font-bold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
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

      {/* Compact Subject-Only View Result Sheet Modal (No full progress report or profile sections) */}
      {resultModalStudentId && (
        <MbaSubjectResultModal
          assignmentId={selectedAssignmentId}
          activeSubject={activeSubject || payload?.subject}
          initialStudentId={resultModalStudentId}
          rosterOverride={mergedModalRoster}
          onClose={() => setResultModalStudentId(null)}
        />
      )}
    </div>
  );
}
