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
  Users,
  X,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';
import { evaluateMcaPaper } from '../../shared/mcaMarkScheme';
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

const PAPER_MODE_LABELS = {
  STANDARD: 'Standard (Combined ≥ 50%)',
  DISSERTATION: 'S4 Dissertation (CA 50 + ESA 150 · Dual ≥ 50%)',
  VIVA: 'S4 Comprehensive Viva (Max 50 · ≥ 50%)',
  SKILL_ENHANCEMENT: 'MCA-SE Pass / Fail (Non-SGPA)',
};

const SKILL_TOGGLE_OPTIONS = [
  { value: 'P', label: 'Pass (P)', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'F', label: 'Fail (F)', activeCls: 'bg-rose-600 text-white border-rose-600' },
  { value: 'PENDING', label: 'Pending', activeCls: 'bg-amber-500 text-white border-amber-500' },
];

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

/**
 * Isolated PG MCA Subject Teacher Marks Entry grid:
 *   - Separated CA Marks (Max 50) & ESA Marks tabs
 *   - Save Draft & Submit Marks actions
 *   - Row "View Marks" opens compact Subject-Only modal (McaSubjectResultModal)
 *   - Header "View Result Sheet" opens full Semester Grade Memorandum (McaSemesterMemorandum)
 */
export default function McaTeacherMarksEntry({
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
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [payload, setPayload] = useState(null);
  const [rowsByStudent, setRowsByStudent] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectModalStudentId, setSubjectModalStudentId] = useState(null);
  const [memoStudentId, setMemoStudentId] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const loadMarks = useCallback(() => {
    setReloadTick((n) => n + 1);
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
        return mcaBasketService.getSubjectMarks({
          assignment_id: selectedAssignmentId,
          semester: selectedSemester || undefined,
        });
      })
      .then((res) => {
        if (!active || !res) return;
        setPayload(res);
        const map = {};
        (res?.students || []).forEach((r) => {
          map[String(r.student_id)] = {
            ...r,
            ca_marks: r.ca_marks ?? '',
            ese_marks: r.ese_marks ?? '',
          };
        });
        setRowsByStudent(map);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail || err?.message || 'Failed to load PG MCA subject marks.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedAssignmentId, selectedSemester, selectedYear, reloadTick]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return semesters;
    return semesters.filter((s) => {
      if (s && typeof s === 'object' && s.year_number !== undefined) {
        return String(s.year_number) === String(selectedYear);
      }
      return true;
    });
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number ?? '') === String(selectedYear);
      const semOk = !selectedSemester || String(sub.semester_number ?? '') === String(selectedSemester);
      return yrOk && semOk;
    });
  }, [subjects, selectedYear, selectedSemester]);

  const rules = payload?.rules || {};
  const paperMode = payload?.paper_mode || 'STANDARD';
  const isSkill = paperMode === 'SKILL_ENHANCEMENT';
  const canEdit = Boolean(payload?.permissions?.can_edit_marks);
  const caMax = Number(rules.ca_max ?? 50);
  const eseMax = Number(rules.ese_max ?? 100);

  const updateRowField = (stuId, patch) => {
    setRowsByStudent((prev) => ({
      ...prev,
      [String(stuId)]: {
        ...(prev[String(stuId)] || {}),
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

  const handleSave = async (targetStatus) => {
    if (!canEdit || !selectedAssignmentId) return;
    setNotice(null);

    const allRows = Object.values(rowsByStudent);
    if (!allRows.length) return;

    for (const r of allRows) {
      if (!isSkill && entryMode === 'CA' && caMax > 0 && !r.is_absent && !r.is_incomplete && r.ca_marks !== '' && r.ca_marks !== null) {
        const val = Number(r.ca_marks);
        if (Number.isNaN(val) || val < 0 || val > caMax) {
          setNotice({
            type: 'error',
            text: `Invalid CA marks for ${r.student_name}: enter between 0 and ${caMax}.`,
          });
          return;
        }
      }
      if (!isSkill && entryMode === 'ESA' && eseMax > 0 && !r.is_absent && !r.is_incomplete && r.ese_marks !== '' && r.ese_marks !== null) {
        const val = Number(r.ese_marks);
        if (Number.isNaN(val) || val < 0 || val > eseMax) {
          setNotice({
            type: 'error',
            text: `Invalid ESA marks for ${r.student_name}: enter between 0 and ${eseMax}.`,
          });
          return;
        }
      }
    }

    try {
      setSavingMode(targetStatus);
      const entries = allRows.map((r) => {
        if (isSkill) {
          return {
            student_id: r.student_id,
            skill_result: r.skill_result || 'PENDING',
            is_absent: Boolean(r.is_absent),
            is_incomplete: Boolean(r.is_incomplete),
          };
        }
        const entry = {
          student_id: r.student_id,
          is_absent: Boolean(r.is_absent),
          is_incomplete: Boolean(r.is_incomplete),
          preserve_when_absent: Boolean(r.is_absent || r.is_incomplete),
        };
        if (entryMode === 'CA') {
          if (!r.is_absent && !r.is_incomplete) {
            entry.ca_marks = r.ca_marks === '' ? null : Number(r.ca_marks);
          }
        } else if (!r.is_absent && !r.is_incomplete) {
          entry.ese_marks = r.ese_marks === '' ? null : Number(r.ese_marks);
        }
        return entry;
      });

      const res = await mcaBasketService.saveSubjectMarks({
        assignment_id: selectedAssignmentId,
        semester: payload?.semester || selectedSemester || undefined,
        entry_mode: entryMode,
        status: targetStatus,
        entries,
      });

      setNotice({
        type: 'success',
        text:
          res?.detail ||
          (targetStatus === 'SUBMITTED'
            ? `PG MCA ${entryMode} marks submitted and synced.`
            : `PG MCA ${entryMode} marks saved as draft.`),
      });
      await loadMarks();
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err?.response?.data?.detail ||
          err?.response?.data?.entries ||
          err?.message ||
          'Failed to save PG MCA marks.',
      });
    } finally {
      setSavingMode(null);
    }
  };

  const activeNavKey = entryMode === 'CA' ? 'CA_MARKS' : 'ESA_MARKS';
  const subjectTitle = payload?.subject?.name || activeSubject?.subject_name || 'MCA Marks';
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
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 transition"
              title="Back to My Classes"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#085447] border border-emerald-200 text-[10px] font-extrabold uppercase">
                  PG MCA
                </span>
                <span className="text-[11px] font-semibold text-slate-500">
                  {PAPER_MODE_LABELS[paperMode] || paperMode}
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 mt-0.5">
                {subjectCode ? `${subjectCode} — ${subjectTitle}` : subjectTitle}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {Object.keys(rowsByStudent).length > 0 && (
              <button
                type="button"
                onClick={() => setMemoStudentId(String(Object.values(rowsByStudent)[0].student_id))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#085447]/30 bg-emerald-50 text-[#085447] text-xs font-extrabold hover:bg-emerald-100 transition"
              >
                <BookOpen className="w-3.5 h-3.5" />
                View Result Sheet
              </button>
            )}
          </div>
        </div>

        {/* Year / Semester / Subject Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <select
            value={selectedYear}
            onChange={(e) => onYearChange && onYearChange(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800"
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
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800"
          >
            {availableSemesters.map((s) => {
              const isObj = s && typeof s === 'object';
              const semVal = isObj ? s.semester_number : s;
              const semLabel = isObj
                ? s.semester_label || s.label || `Semester ${s.semester_number}`
                : `Semester ${s}`;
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
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800"
          >
            {availableSubjects.map((sub) => (
              <option
                key={sub.assignment_id ?? sub.id}
                value={String(sub.assignment_id ?? sub.id)}
              >
                {sub.subject_code ? `${sub.subject_code} — ` : ''}
                {sub.subject_name}
              </option>
            ))}
          </select>
        </div>

        {/* Separated CA Marks & ESA Marks Tabs + Navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.key === activeNavKey;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() =>
                  navigate(tab.route, {
                    state: {
                      yearNumber: selectedYear,
                      semesterNumber: selectedSemester,
                      assignmentId: selectedAssignmentId,
                      subject: activeSubject,
                    },
                  })
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  active
                    ? 'bg-[#085447] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {!loading && payload && !canEdit && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-amber-800">
          <Lock className="w-4 h-4 shrink-0" />
          <span>{payload?.permissions?.read_only_reason || 'View-only marks access.'}</span>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-2 text-xs font-bold ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.type === 'success' && <CheckCircle2 className="w-4 h-4" />}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading PG MCA {entryMode} roster...</span>
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          {error}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search student, roll no..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              />
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(savingMode)}
                  onClick={() => handleSave('DRAFT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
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
                  Submit {entryMode} Marks
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-4 font-bold">Student</th>
                  {isSkill ? (
                    <th className="py-2.5 px-4 font-bold text-center">MCA-SE Status</th>
                  ) : entryMode === 'CA' ? (
                    <>
                      <th className="py-2.5 px-3 font-bold text-center">
                        CA Marks ({caMax})
                      </th>
                      <th className="py-2.5 px-3 font-bold text-center">Flags</th>
                      <th className="py-2.5 px-3 font-bold text-center">Record Status</th>
                    </>
                  ) : (
                    <>
                      <th className="py-2.5 px-3 font-bold text-center">CA ({caMax})</th>
                      <th className="py-2.5 px-3 font-bold text-center">ESA ({eseMax})</th>
                      <th className="py-2.5 px-3 font-bold text-center">Flags</th>
                      <th className="py-2.5 px-3 font-bold text-center">Total ({caMax + eseMax})</th>
                      <th className="py-2.5 px-3 font-bold text-center">Grade / Result</th>
                    </>
                  )}
                  <th className="py-2.5 px-4 font-bold text-right">Subject View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rowsList.map((r) => {
                  const sid = String(r.student_id);
                  const live = evaluateMcaPaper({
                    paperMode,
                    caMarks: r.ca_marks,
                    eseMarks: r.ese_marks,
                    caMax,
                    eseMax,
                    caMinPct: rules.ca_min_pct ?? null,
                    eseMinPct: rules.ese_min_pct ?? null,
                    isAbsent: Boolean(r.is_absent),
                    isIncomplete: Boolean(r.is_incomplete),
                    skillResult: r.skill_result || 'PENDING',
                  });

                  return (
                    <tr key={sid} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <p className="font-bold text-slate-900">{r.student_name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {r.roll_number || r.admission_number || r.register_number}
                        </p>
                      </td>

                      {isSkill ? (
                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            {SKILL_TOGGLE_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={!canEdit}
                                onClick={() =>
                                  updateRowField(sid, {
                                    skill_result: opt.value,
                                    is_absent: false,
                                    is_incomplete: false,
                                  })
                                }
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                                  (r.skill_result || 'PENDING') === opt.value
                                    ? opt.activeCls
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </td>
                      ) : entryMode === 'CA' ? (
                        <>
                          <td className="py-2.5 px-3 text-center">
                            {caMax > 0 ? (
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                max={caMax}
                                disabled={!canEdit || Boolean(r.is_absent) || Boolean(r.is_incomplete)}
                                value={r.ca_marks ?? ''}
                                onChange={(e) =>
                                  updateRowField(sid, { ca_marks: e.target.value })
                                }
                                placeholder={r.is_absent ? 'Ab' : r.is_incomplete ? 'CI' : `0-${caMax}`}
                                className="w-24 text-center rounded-xl border border-slate-200 px-2 py-1 text-xs font-bold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            ) : (
                              <span className="text-slate-400">N/A (ESA Only)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="inline-flex items-center gap-2">
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={Boolean(r.is_absent)}
                                  onChange={(e) =>
                                    updateRowField(sid, {
                                      is_absent: e.target.checked,
                                      is_incomplete: false,
                                    })
                                  }
                                />
                                Ab
                              </label>
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={Boolean(r.is_incomplete)}
                                  onChange={(e) =>
                                    updateRowField(sid, {
                                      is_incomplete: e.target.checked,
                                      is_absent: false,
                                    })
                                  }
                                />
                                CI
                              </label>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="inline-flex items-center gap-1">
                              <span
                                className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10.5px] font-bold ${
                                  r.status === 'SUBMITTED'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                }`}
                              >
                                {r.status === 'SUBMITTED' ? 'Submitted' : 'Draft'}
                              </span>
                              {r.is_absent && (
                                <span className="inline-flex px-1.5 py-0.5 rounded-full border border-rose-200 bg-rose-50 text-rose-700 text-[10px] font-bold">
                                  Ab
                                </span>
                              )}
                              {r.is_incomplete && (
                                <span className="inline-flex px-1.5 py-0.5 rounded-full border border-amber-200 bg-amber-50 text-amber-700 text-[10px] font-bold">
                                  CI
                                </span>
                              )}
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                            {caMax > 0 ? fmtNum(r.ca_marks) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max={eseMax}
                              disabled={!canEdit || Boolean(r.is_absent) || Boolean(r.is_incomplete)}
                              value={r.ese_marks ?? ''}
                              onChange={(e) =>
                                updateRowField(sid, { ese_marks: e.target.value })
                              }
                              placeholder={r.is_absent ? 'Ab' : r.is_incomplete ? 'CI' : `0-${eseMax}`}
                              className="w-24 text-center rounded-xl border border-slate-200 px-2 py-1 text-xs font-bold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="inline-flex items-center gap-2">
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={Boolean(r.is_absent)}
                                  onChange={(e) =>
                                    updateRowField(sid, {
                                      is_absent: e.target.checked,
                                      is_incomplete: false,
                                    })
                                  }
                                />
                                Ab
                              </label>
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={Boolean(r.is_incomplete)}
                                  onChange={(e) =>
                                    updateRowField(sid, {
                                      is_incomplete: e.target.checked,
                                      is_absent: false,
                                    })
                                  }
                                />
                                CI
                              </label>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center font-extrabold text-slate-900">
                            {fmtNum(live.totalMarks)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[10.5px] font-bold ${
                                live.result === 'P'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : live.result === 'PENDING'
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {live.grade
                                ? `${live.grade}${live.percentage !== null ? ` (${live.percentage}%)` : ''} · ${live.result}`
                                : live.reason}
                            </span>
                          </td>
                        </>
                      )}

                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setSubjectModalStudentId(sid)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 transition"
                        >
                          <Eye className="w-3 h-3 text-[#085447]" />
                          View Marks
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Compact Subject-Only View Marks Modal (row button) */}
      {subjectModalStudentId && (
        <McaSubjectResultModal
          assignmentId={selectedAssignmentId}
          activeSubject={activeSubject}
          initialStudentId={subjectModalStudentId}
          rosterOverride={Object.values(rowsByStudent)}
          rulesOverride={rules}
          onClose={() => setSubjectModalStudentId(null)}
        />
      )}

      {/* Full Semester Grade Memorandum Modal (header View Result Sheet button) */}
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
