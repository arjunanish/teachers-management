import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Repeat,
  Search,
  RefreshCw,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Calendar,
  ArrowDownLeft,
  ArrowUpRight,
  Save,
  Pencil,
  X,
  Building2,
  BookOpen,
  Eye,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { hodService } from '../../api/hodService';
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
    title: 'Substitutions',
    subtitle: 'Review substitutions assigned to you and substitutions arranged for your leave requests.',
    showDirectionCards: true,
    showStatsStrip: false,
    showDepartmentFilter: false,
    showFacultyFilter: false,
    showYearSemesterFilter: true,
    showDateFilter: false,
    showStatusFilter: false,
    showClassFilter: false,
    showHodActions: false,
    showDepartmentColumn: false,
  },
  CLASS_TEACHER: {
    title: 'Class Substitutions',
    subtitle: 'View faculty substitution arrangements occurring in your assigned class.',
    showDirectionCards: false,
    showStatsStrip: false,
    showDepartmentFilter: false,
    showFacultyFilter: false,
    showYearSemesterFilter: true,
    showDateFilter: true,
    showStatusFilter: false,
    showClassFilter: true,
    showHodActions: false,
    showDepartmentColumn: false,
  },
  HOD: {
    title: 'Department Substitutions',
    subtitle: 'Filter substitutions by faculty, Admin-enabled Year & Semester, or date, and reassign or review arrangements.',
    showDirectionCards: false,
    showStatsStrip: true,
    showDepartmentFilter: false,
    showFacultyFilter: true,
    showYearSemesterFilter: true,
    showDateFilter: true,
    showStatusFilter: true,
    showClassFilter: false,
    showHodActions: true,
    showDepartmentColumn: false,
  },
  PRINCIPAL: {
    title: 'Institutional Substitutions',
    subtitle: 'College-wide substitution oversight across departments, Year & Semester, and date.',
    showDirectionCards: false,
    showStatsStrip: true,
    showDepartmentFilter: true,
    showFacultyFilter: false,
    showYearSemesterFilter: true,
    showDateFilter: true,
    showStatusFilter: true,
    showClassFilter: false,
    showHodActions: false,
    showDepartmentColumn: true,
  },
};

export default function SubstitutionsView({
  role = 'SUBJECT_TEACHER',
  config = {},
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  forcedYearSemester = '',
  filterContext = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const navigate = useNavigate();
  const normalizedRole = ROLE_CONFIG[role] ? role : 'SUBJECT_TEACHER';
  const isPrincipalMode = normalizedRole === 'PRINCIPAL';

  const cfg = useMemo(
    () => ({
      ...ROLE_CONFIG[normalizedRole],
      ...(config || {}),
      ...(isReadOnlyMode ? { showHodActions: false } : {}),
    }),
    [normalizedRole, config, isReadOnlyMode]
  );

  // Principal-only UG/PG level state
  const [principalLevel, setPrincipalLevel] = useState(
    normalizeLevel(filterContext?.academic_level) || 'UG'
  );

  // Direction state for Subject Teacher ('RECEIVED' | 'SENT')
  const [activeDirection, setActiveDirection] = useState('RECEIVED');

  // Filter states
  const [selectedYearSemester, setSelectedYearSemester] = useState(forcedYearSemester || '');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Data states
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({
    total: 0,
    received: 0,
    sent: 0,
    approved: 0,
    pending: 0,
    unassigned: 0,
  });
  const [enabledYearSemesters, setEnabledYearSemesters] = useState([]);
  const [facultyOptions, setFacultyOptions] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [classTeacherClasses, setClassTeacherClasses] = useState([]);

  // Keep latest dept-level lookup in a ref so loadSubstitutions does NOT recreate on state updates
  const deptLevelMapRef = useRef(new Map());

  // Draft substitute selections, explicit edit-lock state, and row action states for HOD
  const [draftSubs, setDraftSubs] = useState({});
  const [editingRowIds, setEditingRowIds] = useState(() => new Set());
  const [savedLockIds, setSavedLockIds] = useState(() => new Set());
  const [crossModeRows, setCrossModeRows] = useState({});
  const [crossDeptByRow, setCrossDeptByRow] = useState({});
  const [crossFreeByRow, setCrossFreeByRow] = useState({});
  const [loadingCrossRow, setLoadingCrossRow] = useState({});
  const [savingRowId, setSavingRowId] = useState(null);
  const [reviewingLeaveId, setReviewingLeaveId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const ctxDeptId = filterContext?.department_id ?? '';
  const ctxYearId = filterContext?.academic_year_id ?? '';
  const ctxYearNum = filterContext?.year_number ?? '';
  const ctxSemester = filterContext?.semester ?? '';
  const ctxLevel = normalizeLevel(filterContext?.academic_level);

  useEffect(() => {
    if (isPrincipalMode && ctxLevel) {
      setPrincipalLevel((prev) => (prev === ctxLevel ? prev : ctxLevel));
    }
  }, [isPrincipalMode, ctxLevel]);

  const scopedDepartments = useMemo(() => {
    if (!isPrincipalMode) return departments;
    return departments.filter((d) => inferDeptLevel(d) === principalLevel);
  }, [isPrincipalMode, departments, principalLevel]);

  const loadSubstitutions = useCallback(async () => {
    setLoading(true);
    setFeedback({ type: '', message: '' });
    try {
      const params = { scope: normalizedRole };

      if (cfg.showDirectionCards) {
        params.direction = activeDirection;
      }
      if (forcedYearSemester) {
        params.year_semester = forcedYearSemester;
      } else if (selectedYearSemester) {
        params.year_semester = selectedYearSemester;
      }
      if (ctxDeptId) params.department_id = ctxDeptId;
      if (ctxYearId) params.academic_year_id = ctxYearId;
      if (ctxYearNum) params.year_number = ctxYearNum;
      if (ctxSemester) params.semester_number = ctxSemester;

      if (isPrincipalMode) {
        params.academic_level = principalLevel;
      } else if (ctxLevel) {
        params.academic_level = ctxLevel;
      }
      if (cfg.showFacultyFilter && selectedFacultyId) {
        params.faculty_id = selectedFacultyId;
      }
      if (cfg.showDepartmentFilter && selectedDepartmentId) {
        params.department_id = selectedDepartmentId;
      }
      if (cfg.showClassFilter && selectedClassId) {
        params.academic_class_id = selectedClassId;
      }
      if (cfg.showDateFilter && selectedDate) {
        params.date = selectedDate;
      }
      if (cfg.showStatusFilter && selectedStatus && selectedStatus !== 'ALL') {
        params.status = selectedStatus;
      }
      if (searchQuery.trim()) {
        params.search = searchQuery.trim();
      }

      const data = await subjectTeacherService.getSubstitutions(params);
      const rawList = Array.isArray(data?.items) ? data.items : [];

      const seenIds = new Set();
      const deduped = rawList.filter((it) => {
        if (!it || seenIds.has(it.id)) return false;
        seenIds.add(it.id);
        return true;
      });

      const nextDeptList = Array.isArray(data?.departments) ? data.departments : null;
      if (nextDeptList) {
        const nextMap = new Map();
        nextDeptList.forEach((d) => {
          if (d?.id !== undefined && d?.id !== null) {
            nextMap.set(String(d.id), inferDeptLevel(d));
          }
        });
        deptLevelMapRef.current = nextMap;
        setDepartments(nextDeptList);
      }

      const finalItems = isPrincipalMode
        ? deduped.filter((it) => {
            const itLvl =
              normalizeLevel(it?.academic_level || it?.level || it?.programme_level) ||
              (it?.department_id
                ? deptLevelMapRef.current.get(String(it.department_id))
                : null);
            return !itLvl || itLvl === principalLevel;
          })
        : deduped;

      setItems(finalItems);
      setCounts(
        data?.counts || {
          total: finalItems.length,
          received: 0,
          sent: 0,
          approved: 0,
          pending: 0,
          unassigned: 0,
        }
      );
      setEnabledYearSemesters(
        Array.isArray(data?.enabled_year_semesters) ? data.enabled_year_semesters : []
      );
      if (Array.isArray(data?.faculty_options)) {
        setFacultyOptions(data.faculty_options);
      }
      if (Array.isArray(data?.class_teacher_classes)) {
        setClassTeacherClasses(data.class_teacher_classes);
      }

      const nextDrafts = {};
      finalItems.forEach((it) => {
        nextDrafts[it.id] = it.substitute_teacher_id ?? '';
      });
      setDraftSubs(nextDrafts);
    } catch (err) {
      setItems([]);
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Unable to load substitution records.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    normalizedRole,
    isPrincipalMode,
    principalLevel,
    cfg.showDirectionCards,
    cfg.showFacultyFilter,
    cfg.showDepartmentFilter,
    cfg.showClassFilter,
    cfg.showDateFilter,
    cfg.showStatusFilter,
    activeDirection,
    selectedYearSemester,
    forcedYearSemester,
    ctxDeptId,
    ctxYearId,
    ctxYearNum,
    ctxSemester,
    selectedFacultyId,
    selectedDepartmentId,
    selectedClassId,
    selectedDate,
    selectedStatus,
    searchQuery,
  ]);

  useEffect(() => {
    loadSubstitutions();
  }, [loadSubstitutions]);

  const selectedFilterFaculty = useMemo(() => {
    if (!selectedFacultyId) return null;
    return facultyOptions.find((f) => String(f.id) === String(selectedFacultyId)) || null;
  }, [facultyOptions, selectedFacultyId]);

  const selectedFilterFacultySubjects = useMemo(() => {
    if (!selectedFilterFaculty) return [];
    const list = Array.isArray(selectedFilterFaculty.assigned_subjects)
      ? selectedFilterFaculty.assigned_subjects
      : [];
    if (!selectedYearSemester) return list;
    const [, semPart] = selectedYearSemester.split('-');
    if (!semPart) return list;
    return list.filter((s) => String(s.semester_number) === String(semPart));
  }, [selectedFilterFaculty, selectedYearSemester]);

  const handleResetFilters = () => {
    setSelectedYearSemester('');
    setSelectedFacultyId('');
    setSelectedDepartmentId('');
    setSelectedClassId('');
    setSelectedDate('');
    setSelectedStatus('ALL');
    setSearchQuery('');
  };

  const handleEnterEditMode = (item) => {
    setDraftSubs((prev) => ({
      ...prev,
      [item.id]: item.substitute_teacher_id ?? '',
    }));
    setEditingRowIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
  };

  const handleCancelEditMode = (item) => {
    setDraftSubs((prev) => ({
      ...prev,
      [item.id]: item.substitute_teacher_id ?? '',
    }));
    setEditingRowIds((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
  };

  const handleSaveSubTeacher = async (item) => {
    setSavingRowId(item.id);
    setFeedback({ type: '', message: '' });
    try {
      const chosen = Object.prototype.hasOwnProperty.call(draftSubs, item.id)
        ? draftSubs[item.id]
        : item.substitute_teacher_id;
      await subjectTeacherService.updateLeaveSubstitutions(item.leave_request_id, [
        {
          id: item.id,
          date: item.date,
          period: item.period,
          substitute_teacher_id: chosen === '' || chosen === null ? null : Number(chosen),
        },
      ]);
      setSavedLockIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      setEditingRowIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      await loadSubstitutions();
      setFeedback({
        type: 'success',
        message: `Substitute teacher saved for ${item.date} (Period ${item.period}). Click Edit to modify.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to save substitute teacher.',
      });
    } finally {
      setSavingRowId(null);
    }
  };

  const handleHodDecision = async (item, decision) => {
    setReviewingLeaveId(item.leave_request_id);
    setFeedback({ type: '', message: '' });
    try {
      if (decision === 'APPROVED') {
        const chosen = Object.prototype.hasOwnProperty.call(draftSubs, item.id)
          ? draftSubs[item.id]
          : item.substitute_teacher_id;
        if (chosen !== (item.substitute_teacher_id ?? '')) {
          await subjectTeacherService.updateLeaveSubstitutions(item.leave_request_id, [
            {
              id: item.id,
              date: item.date,
              period: item.period,
              substitute_teacher_id: chosen === '' || chosen === null ? null : Number(chosen),
            },
          ]);
        }
      }
      await subjectTeacherService.hodReviewLeave(item.leave_request_id, decision);
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      setEditingRowIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      await loadSubstitutions();
      setFeedback({
        type: 'success',
        message:
          decision === 'APPROVED'
            ? `Substitution & leave approved for ${item.absent_faculty_name}.`
            : `Leave & substitution declined for ${item.absent_faculty_name}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to process approval decision.',
      });
    } finally {
      setReviewingLeaveId(null);
    }
  };

  const handleTargetHodDecision = async (item, decision) => {
    setSavingRowId(item.id);
    setFeedback({ type: '', message: '' });
    try {
      const res = await hodService.actionCrossDeptFacultyRequest(
        `sub-${item.id}`,
        decision,
        'CROSS_DEPT_SUBSTITUTION'
      );
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await loadSubstitutions();
      setFeedback({
        type: 'success',
        message:
          res?.message ||
          (decision === 'APPROVE'
            ? 'Cross-department substitution approved and activated.'
            : 'Cross-department substitution declined.'),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to process target HOD decision.',
      });
    } finally {
      setSavingRowId(null);
    }
  };

  const handleToggleRowCrossDept = async (item) => {
    const next = !crossModeRows[item.id];
    setCrossModeRows((prev) => ({ ...prev, [item.id]: next }));
    if (next && departments.length === 0) {
      try {
        const res = await subjectTeacherService.getCrossDepartmentFreeTeachers({
          date: item.date,
          period: item.period,
          leave_request_id: item.leave_request_id,
        });
        if (Array.isArray(res?.departments)) setDepartments(res.departments);
      } catch {
        // Ignore empty department fallback
      }
    }
  };

  const handleSelectRowCrossDept = async (item, deptId) => {
    setCrossDeptByRow((prev) => ({ ...prev, [item.id]: deptId }));
    setDraftSubs((prev) => ({ ...prev, [item.id]: '' }));
    if (!deptId) {
      setCrossFreeByRow((prev) => ({ ...prev, [item.id]: [] }));
      return;
    }
    try {
      setLoadingCrossRow((prev) => ({ ...prev, [item.id]: true }));
      const res = await subjectTeacherService.getCrossDepartmentFreeTeachers({
        date: item.date,
        period: item.period,
        department_id: deptId,
        leave_request_id: item.leave_request_id,
      });
      if (Array.isArray(res?.departments)) setDepartments(res.departments);
      setCrossFreeByRow((prev) => ({
        ...prev,
        [item.id]: Array.isArray(res?.free_teachers) ? res.free_teachers : [],
      }));
    } catch {
      setCrossFreeByRow((prev) => ({ ...prev, [item.id]: [] }));
    } finally {
      setLoadingCrossRow((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const getStatusBadge = (item) => {
    const label = item.status_label || 'Pending';
    if (label === 'Draft') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          Draft · Pending {item.target_department_name || 'Target'} HOD
        </span>
      );
    }
    if (label === 'Approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#e4f7f4] text-[#085447] border border-teal-200 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-[#107b70]" />
          Approved
        </span>
      );
    }
    if (label === 'Rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        Pending HOD
      </span>
    );
  };

  const isSubjectReceived =
    normalizedRole === 'SUBJECT_TEACHER' && activeDirection === 'RECEIVED';
  const isSubjectSent = normalizedRole === 'SUBJECT_TEACHER' && activeDirection === 'SENT';

  return (
    <div className="w-full max-w-[1550px] mx-auto space-y-5 pb-14 animate-fadeIn font-sans text-slate-800">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold text-teal-700 uppercase tracking-wider flex items-center gap-1.5">
            <Repeat className="w-3.5 h-3.5" />
            {normalizedRole === 'SUBJECT_TEACHER'
              ? 'Subject Teacher Portal'
              : normalizedRole === 'CLASS_TEACHER'
              ? 'Class Teacher Portal'
              : normalizedRole === 'HOD'
              ? 'Department Administration'
              : 'Principal Oversight'}
          </p>
          <div className="flex items-center gap-2 flex-wrap mt-0.5">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {cfg.title}
            </h1>
            {isPrincipalMode && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Principal View-Only
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPrincipalMode
              ? principalLevel === 'PG'
                ? 'Postgraduate (PG) substitution oversight · 6 Periods/Day · PG-150 Scheme.'
                : 'Undergraduate (UG · FYUGP) substitution oversight · 5 Periods/Day.'
              : cfg.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
                    setSelectedYearSemester('');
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

          {normalizedRole === 'SUBJECT_TEACHER' && (
            <button
              type="button"
              onClick={() => navigate('/subject-teacher/leave-request')}
              className="px-3.5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              Request Leave &amp; Substitute
            </button>
          )}
          <button
            type="button"
            onClick={loadSubstitutions}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback.message && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-bold flex items-center gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Subject Teacher Summary / Selector Cards */}
      {cfg.showDirectionCards && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => setActiveDirection('RECEIVED')}
            className={`text-left rounded-2xl p-5 border transition cursor-pointer flex items-center justify-between gap-4 ${
              activeDirection === 'RECEIVED'
                ? 'bg-[#e4f7f4]/70 border-[#107b70] ring-1 ring-[#107b70] shadow-xs'
                : 'bg-white border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-[#085447] text-white flex items-center justify-center shrink-0">
                  <ArrowDownLeft className="w-4 h-4" />
                </span>
                <span className="text-sm font-black text-slate-900">Substitution Received</span>
              </div>
              <p className="text-xs text-slate-500">
                Periods assigned to you as substitute faculty (approved and managed by HOD).
              </p>
            </div>
            <div className="text-right shrink-0">
              <span className="text-2xl font-black text-[#085447]">{counts.received ?? 0}</span>
              <p className="text-[10px] font-bold uppercase text-teal-700 tracking-wider">Assigned</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveDirection('SENT')}
            className={`text-left rounded-2xl p-5 border transition cursor-pointer flex items-center justify-between gap-4 ${
              activeDirection === 'SENT'
                ? 'bg-[#e4f7f4]/70 border-[#107b70] ring-1 ring-[#107b70] shadow-xs'
                : 'bg-white border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-teal-100 text-[#085447] flex items-center justify-center shrink-0">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
                <span className="text-sm font-black text-slate-900">Substitution Sent</span>
              </div>
              <p className="text-xs text-slate-500">
                Substitutions arranged for your submitted leave requests and their approval status.
              </p>
            </div>
            <div className="text-right shrink-0">
              <span className="text-2xl font-black text-slate-900">{counts.sent ?? 0}</span>
              <p className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">Sent</p>
            </div>
          </button>
        </div>
      )}

      {/* HOD / Principal Summary Strip */}
      {cfg.showStatsStrip && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl p-4 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Substitutions</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{counts.total ?? 0}</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Approved</p>
            <p className="text-2xl font-black text-[#085447] mt-1">{counts.approved ?? 0}</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Pending Review</p>
            <p className="text-2xl font-black text-amber-700 mt-1">{counts.pending ?? 0}</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-200">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Unassigned Teacher</p>
            <p className="text-2xl font-black text-rose-700 mt-1">{counts.unassigned ?? 0}</p>
          </div>
        </div>
      )}

      {/* Filter Bar + Table Card */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search faculty, subject, or class..."
              className="w-full pl-10 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
            />
          </div>

          {cfg.showClassFilter && classTeacherClasses.length > 1 && (
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="">All My Classes ({classTeacherClasses.length})</option>
              {classTeacherClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          {cfg.showDepartmentFilter && (
            <select
              value={selectedDepartmentId}
              onChange={(e) => {
                setSelectedDepartmentId(e.target.value);
                setSelectedYearSemester('');
              }}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="">
                All {isPrincipalMode ? `${principalLevel} ` : ''}Departments
              </option>
              {scopedDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          )}

          {cfg.showFacultyFilter && (
            <select
              value={selectedFacultyId}
              onChange={(e) => setSelectedFacultyId(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="">All Faculty ({facultyOptions.length})</option>
              {facultyOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.full_name}
                </option>
              ))}
            </select>
          )}

          {cfg.showYearSemesterFilter && (
            <select
              value={selectedYearSemester}
              onChange={(e) => setSelectedYearSemester(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="">All Years &amp; Semesters</option>
              {enabledYearSemesters.map((ys) => (
                <option key={ys.key} value={ys.key}>
                  {ys.label}
                </option>
              ))}
            </select>
          )}

          {cfg.showDateFilter && (
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
              />
            </div>
          )}

          {cfg.showStatusFilter && (
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="ALL">Status: All</option>
              <option value="PENDING">Pending HOD</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          )}

          {(selectedYearSemester ||
            selectedFacultyId ||
            selectedDepartmentId ||
            selectedClassId ||
            selectedDate ||
            selectedStatus !== 'ALL' ||
            searchQuery) && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-2 text-xs font-bold text-teal-700 hover:bg-teal-50 rounded-xl cursor-pointer transition"
            >
              Reset
            </button>
          )}
        </div>

        {cfg.showFacultyFilter && selectedFilterFaculty && (
          <div className="rounded-2xl border border-teal-200 bg-teal-50/60 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-black text-[#085447]">
                {selectedFilterFaculty.full_name} — Assigned Subjects
                {selectedYearSemester
                  ? ` (${
                      enabledYearSemesters.find((y) => y.key === selectedYearSemester)?.label ||
                      'Selected Semester'
                    })`
                  : ''}
                :
              </span>
              {selectedFilterFacultySubjects.length === 0 ? (
                <span className="text-slate-500 italic">
                  No subjects assigned for this context.
                </span>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {selectedFilterFacultySubjects.map((s, idx) => (
                    <span
                      key={`fac-ctx-sub-${s.subject_id || idx}-${s.semester_number || idx}`}
                      className="px-2.5 py-0.5 rounded-full bg-white border border-teal-200 text-teal-900 font-bold text-[11px]"
                    >
                      {s.subject_name}
                      {s.subject_code ? ` (${s.subject_code})` : ''}
                      {!selectedYearSemester && s.year_semester_label
                        ? ` · ${s.year_semester_label}`
                        : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="overflow-x-auto w-full">
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead>
              <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                <th className="py-2.5 px-3">{isSubjectSent ? 'Leave Dates' : 'Date'}</th>
                <th className="py-2.5 px-3">Period</th>
                {cfg.showDepartmentColumn && <th className="py-2.5 px-3">Department</th>}
                <th className="py-2.5 px-3">Year &amp; Semester</th>
                {!isSubjectSent && <th className="py-2.5 px-3">Absent Faculty</th>}
                {!isSubjectReceived && <th className="py-2.5 px-3">Substitute Faculty</th>}
                <th className="py-2.5 px-3">Subject</th>
                <th className="py-2.5 px-3">Status</th>
                {cfg.showHodActions && <th className="py-2.5 px-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-14 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                    <span>Loading substitution records...</span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-14 text-center text-slate-400 space-y-1">
                    <p className="font-bold text-slate-600">No substitutions found</p>
                    <p className="text-[11px]">
                      {normalizedRole === 'SUBJECT_TEACHER'
                        ? isSubjectReceived
                          ? 'No substitution duties have been assigned to you.'
                          : 'You have not arranged any substitutions via leave requests yet.'
                        : isPrincipalMode
                        ? `No ${principalLevel} substitution records matched the selected filters.`
                        : 'No substitution records matched the selected filters.'}
                    </p>
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const selectedDraftVal = Object.prototype.hasOwnProperty.call(draftSubs, item.id)
                    ? draftSubs[item.id] ?? ''
                    : item.substitute_teacher_id ?? '';

                  const isCrossRowMode = Boolean(crossModeRows[item.id]);
                  const teacherOptionsMap = new Map();
                  if (item.substitute_teacher_id && item.substitute_teacher_name) {
                    teacherOptionsMap.set(item.substitute_teacher_id, {
                      id: item.substitute_teacher_id,
                      full_name:
                        item.is_cross_department && item.substitute_department_name
                          ? `${item.substitute_teacher_name} (${item.substitute_department_name})`
                          : item.substitute_teacher_name,
                      context_subjects_label: '',
                    });
                  }
                  const rowFreePool = isCrossRowMode
                    ? crossFreeByRow[item.id] || []
                    : item.free_teachers || [];
                  rowFreePool.forEach((ft) => {
                    teacherOptionsMap.set(ft.id, ft);
                  });
                  const teacherOptions = Array.from(teacherOptionsMap.values());
                  const selectedTeacherOption = teacherOptions.find(
                    (t) => String(t.id) === String(selectedDraftVal)
                  );

                  const isBusy =
                    savingRowId === item.id || reviewingLeaveId === item.leave_request_id;
                  const canHodModify =
                    cfg.showHodActions &&
                    (item.can_modify !== undefined ? item.can_modify : item.hod_status !== 'REJECTED');
                  const hasSavedAssignment =
                    Boolean(item.substitute_teacher_id) || savedLockIds.has(item.id);
                  const isEditing = editingRowIds.has(item.id);
                  const isLocked = hasSavedAssignment && !isEditing;
                  const isDirty =
                    String(selectedDraftVal ?? '') !== String(item.substitute_teacher_id ?? '');

                  return (
                    <tr
                      key={`sub-row-${item.id}`}
                      className="hover:bg-slate-50/70 transition align-top"
                    >
                      <td className="py-3 px-3 whitespace-nowrap">
                        {isSubjectSent ? (
                          <div>
                            <p className="font-bold text-slate-800">
                              {item.from_date === item.to_date
                                ? item.from_date
                                : `${item.from_date} to ${item.to_date}`}
                            </p>
                            <p className="text-[10.5px] text-slate-400">
                              Slot: {item.date}
                              {item.day_name ? ` (${item.day_name})` : ''}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-bold text-slate-800">{item.date || '—'}</p>
                            {item.day_name && (
                              <p className="text-[10.5px] text-slate-400">{item.day_name}</p>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 font-mono font-bold text-teal-800 whitespace-nowrap">
                        P{item.period}
                      </td>

                      {cfg.showDepartmentColumn && (
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                            <Building2 className="w-3 h-3 text-slate-400" />
                            {item.department_code || item.department_name || '—'}
                          </span>
                        </td>
                      )}

                      <td className="py-3 px-3">
                        <p className="font-semibold text-slate-800 whitespace-nowrap">
                          {item.year_semester_label || '—'}
                        </p>
                        {item.class_name && (
                          <p className="text-[10.5px] text-slate-400 truncate max-w-[180px]">
                            {item.class_name}
                          </p>
                        )}
                      </td>

                      {!isSubjectSent && (
                        <td className="py-3 px-3 font-bold text-slate-900 whitespace-nowrap">
                          {item.absent_faculty_name || '—'}
                        </td>
                      )}

                      {!isSubjectReceived && (
                        <td className="py-3 px-3">
                          {canHodModify ? (
                            <div className="space-y-1 max-w-[260px]">
                              {!isLocked && (
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[9.5px] font-bold uppercase text-slate-400">
                                    {isCrossRowMode ? 'Other Dept' : 'Own Dept'}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleToggleRowCrossDept(item)}
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border cursor-pointer ${
                                      isCrossRowMode
                                        ? 'bg-teal-50 text-[#085447] border-teal-200'
                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-[#085447]'
                                    }`}
                                  >
                                    {isCrossRowMode ? 'Own Dept' : 'Choose Another Dept'}
                                  </button>
                                </div>
                              )}
                              {!isLocked && isCrossRowMode && (
                                <select
                                  value={crossDeptByRow[item.id] || ''}
                                  disabled={isBusy}
                                  onChange={(e) => handleSelectRowCrossDept(item, e.target.value)}
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50/40 text-xs font-semibold text-slate-800 focus:outline-none focus:border-teal-600"
                                >
                                  <option value="">— Select Department —</option>
                                  {departments.map((d) => (
                                    <option key={d.id} value={String(d.id)}>
                                      {d.name} ({d.code})
                                    </option>
                                  ))}
                                </select>
                              )}
                              <select
                                value={selectedDraftVal}
                                disabled={
                                  isLocked ||
                                  isBusy ||
                                  (isCrossRowMode &&
                                    (!crossDeptByRow[item.id] ||
                                      Boolean(loadingCrossRow[item.id])))
                                }
                                onChange={(e) =>
                                  setDraftSubs((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value === '' ? '' : Number(e.target.value),
                                  }))
                                }
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none ${
                                  isLocked
                                    ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                                    : 'bg-white border-slate-300 text-slate-800 focus:border-teal-600'
                                }`}
                              >
                                <option value="">
                                  {loadingCrossRow[item.id]
                                    ? 'Loading free faculty...'
                                    : '— Select Substitute —'}
                                </option>
                                {teacherOptions.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.full_name}
                                    {t.context_subjects_label
                                      ? ` — ${t.context_subjects_label}`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                              {selectedTeacherOption && (
                                <p className="text-[10px] font-medium text-teal-800 leading-snug">
                                  {selectedTeacherOption.context_subjects_label
                                    ? `${
                                        item.semester_number ? `Sem ${item.semester_number}` : 'Context'
                                      } subjects: ${selectedTeacherOption.context_subjects_label}`
                                    : item.semester_number
                                    ? `No subjects assigned in Sem ${item.semester_number}`
                                    : ''}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="font-semibold text-slate-800 whitespace-nowrap">
                              {item.substitute_teacher_name || (
                                <span className="text-amber-700 italic">Unassigned</span>
                              )}
                            </span>
                          )}
                        </td>
                      )}

                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                          <span className="font-semibold text-slate-800 truncate max-w-[200px]">
                            {item.subject_name || '—'}
                            {item.subject_code ? ` (${item.subject_code})` : ''}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <div className="space-y-1">
                          {getStatusBadge(item)}
                          {normalizedRole === 'PRINCIPAL' && (
                            <p className="text-[10px] text-slate-400">
                              Principal: {item.principal_status}
                            </p>
                          )}
                        </div>
                      </td>

                      {cfg.showHodActions && (
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canHodModify && (
                              <>
                                {isLocked ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleEnterEditMode(item)}
                                    title="Unlock to modify substitute teacher"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                ) : (
                                  hasSavedAssignment && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleCancelEditMode(item)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-500 border border-slate-200 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                                    >
                                      <X className="w-3 h-3" />
                                      <span>Cancel</span>
                                    </button>
                                  )
                                )}

                                <button
                                  type="button"
                                  disabled={isLocked || isBusy || (hasSavedAssignment && !isDirty)}
                                  onClick={() => handleSaveSubTeacher(item)}
                                  title={isLocked ? 'Saved — click Edit to modify' : 'Save substitute teacher'}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                                    isLocked || (hasSavedAssignment && !isDirty)
                                      ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                      : 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100 cursor-pointer'
                                  }`}
                                >
                                  {savingRowId === item.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Save className="w-3 h-3" />
                                  )}
                                  <span>{isLocked ? 'Saved' : 'Save'}</span>
                                </button>
                              </>
                            )}

                            {item.can_approve_target && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleTargetHodDecision(item, 'APPROVE')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#107b70] hover:bg-[#0d685f] text-white cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Approve Cross-Dept</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleTargetHodDecision(item, 'REJECT')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer disabled:opacity-50"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Decline</span>
                                </button>
                              </>
                            )}

                            {canHodModify && item.hod_status === 'PENDING' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleHodDecision(item, 'APPROVED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#107b70] hover:bg-[#0d685f] text-white cursor-pointer disabled:opacity-50"
                                >
                                  {reviewingLeaveId === item.leave_request_id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3 h-3" />
                                  )}
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleHodDecision(item, 'REJECTED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer disabled:opacity-50"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Reject</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}