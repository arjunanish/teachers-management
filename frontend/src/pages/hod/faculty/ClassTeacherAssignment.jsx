import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Building,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Check,
  UserCheck,
  History,
  Layers,
  Lock,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { teacherService } from '../../../api/teacherService';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';

export default function ClassTeacherAssignment({
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
  selectedAcademicYearName = '',
  onNavigateSection = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isEnglishDept, activeCourse, activeStream, isPrincipalScope } = useHodStream();
  const isEmbeddedView = Boolean(isPrincipalView || isPrincipalScope);
  const [loading, setLoading] = useState(true);

  const [facultyList, setFacultyList] = useState([]);
  const [activeBatches, setActiveBatches] = useState([]);
  const [previousBatches, setPreviousBatches] = useState([]);
  const [currentDepartment, setCurrentDepartment] = useState({ name: '', code: '', id: null });

  // Toggle between 'ACTIVE' cohorts and 'PREVIOUS' historical batches
  const [batchScope, setBatchScope] = useState('ACTIVE');
  const [selectedYear, setSelectedYear] = useState('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState(null);
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedSourceStream, setSelectedSourceStream] = useState('COMM_ENGLISH');
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg('');

      const ctxParams = filterContext && typeof filterContext === 'object' ? { ...filterContext } : {};
      if (ctxParams.department_id) {
        ctxParams.department = ctxParams.department_id;
      }
      const streamParams = {
        ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
        ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
        ...ctxParams,
      };
      const [structureRes, facRes, activeRes, previousRes] = await Promise.all([
        hodService.getSavedStructure().catch(() => null),
        hodService.getFacultyProfiles(ctxParams).catch(() => []),
        teacherService.getClassTeacherAssignments({ view: 'batches', archived: 'false', ...streamParams }),
        teacherService.getClassTeacherAssignments({ view: 'batches', archived: 'true', ...streamParams }).catch(() => []),
      ]);

      let deptInfo = { name: '', code: '', id: null };
      if (structureRes?.department) {
        deptInfo = {
          name: structureRes.department.name || '',
          code: structureRes.department.code || '',
          id: structureRes.department.id || null,
          classTeacherDisabled: Boolean(structureRes.department.class_teacher_disabled),
        };
      } else if (user?.department_name || user?.department_code || user?.department) {
        deptInfo = {
          name:
            user.department_name ||
            (typeof user.department === 'string' ? user.department : 'Department'),
          code: user.department_code || '',
          id: user.department_id || (typeof user.department === 'number' ? user.department : null),
          classTeacherDisabled: Boolean(user?.class_teacher_disabled),
        };
      }
      setCurrentDepartment(deptInfo);

      const fList = Array.isArray(facRes) ? facRes : facRes?.results || facRes?.faculty || [];
      setFacultyList(fList);

      const activeList = Array.isArray(activeRes) ? activeRes : activeRes?.results || [];
      const prevList = Array.isArray(previousRes) ? previousRes : previousRes?.results || [];
      setActiveBatches(activeList);
      setPreviousBatches(prevList);
    } catch (err) {
      console.error('Failed to load batch class teacher data:', err);
      setErrorMsg(
        err?.response?.data?.detail ||
          'Failed to load batch assignments from server. Please check backend connection.'
      );
    } finally {
      setLoading(false);
    }
  }, [
    user,
    isEnglishDept,
    activeCourse?.id,
    activeStream,
    filterContext?.department_id,
    filterContext?.academic_year_id,
    filterContext?.year_number,
    filterContext?.semester,
  ]);

  useEffect(() => {
    if (isEmbeddedView) {
      setSelectedYear(selectedAcademicYearName || 'ALL');
    }
  }, [isEmbeddedView, selectedAcademicYearName]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reset year filter when switching between Active and Previous batches
  const handleScopeChange = (nextScope) => {
    setBatchScope(nextScope);
    setSelectedYear('ALL');
    setSelectedStatusFilter('ALL');
  };

  const currentScopeRows = useMemo(() => {
    return batchScope === 'PREVIOUS' ? previousBatches : activeBatches;
  }, [batchScope, activeBatches, previousBatches]);

  const batchFilterOptions = useMemo(() => {
    const names = currentScopeRows.map((b) => b.academic_year_name).filter(Boolean);
    return Array.from(new Set(names));
  }, [currentScopeRows]);

  const mappedBatches = useMemo(() => {
    return currentScopeRows.map((row) => {
      const hasTeacher = Boolean(row.faculty_id && row.faculty_name);
      const teacherName = row.faculty_name || '';
      const initials = teacherName
        .split(' ')
        .map((n) => n[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();

      const facObj = hasTeacher
        ? facultyList.find(
            (f) =>
              (row.faculty_profile_id && String(f.id) === String(row.faculty_profile_id)) ||
              (f.user_id && String(f.user_id) === String(row.faculty_id)) ||
              (f.id && String(f.id) === String(row.faculty_id))
          )
        : null;

      const enabledSems = Array.isArray(row.enabled_semesters) ? row.enabled_semesters : [];
      const semLabel =
        enabledSems.length > 0
          ? enabledSems.map((s) => `Sem ${s}`).join(', ')
          : row.active_semester
          ? `Sem ${row.active_semester}`
          : 'No active semester';

      return {
        batch_key: row.batch_key,
        academic_class_id: row.academic_class_id,
        course_id: row.course_id || null,
        course_code: row.course_code || currentDepartment.code || 'Program',
        course_name: row.course_name || '',
        academic_year_name: row.academic_year_name || '',
        year_number: row.year_number,
        enabled_semesters: enabledSems,
        sem_label: semLabel,
        student_count: Number(row.students_count || 0),
        is_archived: Boolean(row.is_archived),
        is_current: Boolean(row.is_current),
        approval_status: row.approval_status || 'APPROVED',
        pending_faculty_name: row.pending_faculty_name || '',
        assigned_teacher: hasTeacher
          ? {
              id: facObj ? String(facObj.id || facObj.user_id) : String(row.faculty_id),
              user_id: String(row.faculty_id),
              name: teacherName,
              initials: initials || 'CT',
              designation: row.designation || facObj?.designation || 'Assistant Professor',
              employee_id: row.employee_id || facObj?.employee_id || '',
            }
          : null,
        status:
          row.approval_status === 'PENDING'
            ? 'Pending Approval'
            : hasTeacher
            ? 'Assigned'
            : 'Unassigned',
        assigned_date: row.assigned_date || (hasTeacher ? 'Batch-wide active' : 'Needs assignment'),
      };
    });
  }, [currentScopeRows, facultyList, currentDepartment]);

  const filteredBatches = useMemo(() => {
    return mappedBatches.filter((b) => {
      if (isEnglishDept && activeCourse?.id && b.course_id && String(b.course_id) !== String(activeCourse.id)) {
        return false;
      }
      if (selectedYear !== 'ALL' && b.academic_year_name !== selectedYear) {
        return false;
      }
      if (selectedStatusFilter === 'ASSIGNED' && b.status !== 'Assigned') return false;
      if (selectedStatusFilter === 'UNASSIGNED' && b.status !== 'Unassigned') return false;
      return true;
    });
  }, [mappedBatches, selectedYear, selectedStatusFilter, isEnglishDept, activeCourse?.id]);

  const badgeMetrics = useMemo(() => {
    const total = filteredBatches.length;
    const assigned = filteredBatches.filter((b) => b.status === 'Assigned').length;
    const unassigned = total - assigned;
    const label = batchScope === 'PREVIOUS' ? 'past cohorts' : 'active batches';
    return `${total} ${label} · ${assigned} assigned · ${unassigned} unassigned`;
  }, [filteredBatches, batchScope]);

  const handleOpenAssignModal = (batch) => {
    if (batch.is_archived) return;
    setSelectedBatch(batch);
    const isLitBatch = Boolean(
      isEnglishDept &&
        (activeStream === 'LITERATURE' ||
          /LIT/i.test(`${batch.course_code || ''} ${batch.course_name || ''}`))
    );
    setSelectedSourceStream(isLitBatch ? 'COMM_ENGLISH' : 'DIRECT');
    if (batch.assigned_teacher?.id) {
      setSelectedFacultyId(String(batch.assigned_teacher.id));
    } else if (facultyList.length > 0) {
      const firstFac = facultyList[0];
      setSelectedFacultyId(String(firstFac.id || firstFac.user_id || ''));
    } else {
      setSelectedFacultyId('');
    }
    setModalOpen(true);
  };

  const isSelectedBatchLiterature = Boolean(
    selectedBatch &&
      isEnglishDept &&
      (activeStream === 'LITERATURE' ||
        /LIT/i.test(`${selectedBatch.course_code || ''} ${selectedBatch.course_name || ''}`))
  );

  const handleSaveAssignment = async (e) => {
    e.preventDefault();
    if (!selectedFacultyId || !selectedBatch) return;

    try {
      setSubmitting(true);
      setErrorMsg('');

      const routeForApproval = Boolean(
        isSelectedBatchLiterature && selectedSourceStream === 'COMM_ENGLISH'
      );
      const payload = {
        academic_class_id: selectedBatch.academic_class_id,
        faculty_id: String(selectedFacultyId),
        ...(isSelectedBatchLiterature
          ? { source_stream: selectedSourceStream, route_for_approval: routeForApproval }
          : {}),
      };

      const res = await teacherService.saveClassTeacherAssignment(payload);
      const chosenTeacher = facultyList.find(
        (f) =>
          String(f.id) === String(selectedFacultyId) ||
          String(f.user_id) === String(selectedFacultyId)
      );
      const teacherName =
        res?.faculty_name || chosenTeacher?.full_name || chosenTeacher?.name || 'Faculty';

      setToastMsg(
        res?.approval_status === 'PENDING'
          ? `Literature Class Teacher request for ${teacherName} (from BA Communicative English) routed for approval.`
          : `Assigned ${teacherName} as Class Teacher for ${selectedBatch.course_code} Batch ${selectedBatch.academic_year_name} (synced across all semesters).`
      );
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      setTimeout(() => setToastMsg(''), 5000);

      setModalOpen(false);
      await loadData();
    } catch (err) {
      setErrorMsg(err?.response?.data?.detail || err.message || 'Failed to save assignment.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] space-y-3 font-sans">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <p className="text-xs font-bold text-slate-500">
          Loading batch cohorts &amp; class teachers from server...
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 animate-fadeIn pb-12 font-sans text-slate-800">
      <div>
        <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-1">
          FACULTY &amp; WORKLOAD
        </p>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">Faculty Management</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage faculty profiles, academic responsibilities, subjects, and cohort-level class
          teacher continuity for {currentDepartment.name || 'your department'}.
        </p>
      </div>

      {!isEmbeddedView && (
      <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/profiles')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Teacher Profiles
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/workload')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Workload
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/subject-allocation')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Subject Allocation
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/class-teacher')}
          className="pb-3 border-b-2 border-[#107b70] text-[#107b70] font-black cursor-pointer whitespace-nowrap"
        >
          Class Teacher Assignment
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/leave')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Leave Management
        </button>
      </div>
      )}

      {toastMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs space-y-6">
        {(currentDepartment.classTeacherDisabled || user?.class_teacher_disabled) ? (
          <div className="py-12 px-4 text-center space-y-2.5 bg-slate-50 rounded-2xl border border-slate-200/80">
            <div className="w-11 h-11 rounded-2xl bg-slate-200/70 text-slate-600 flex items-center justify-center mx-auto">
              <Lock className="w-5 h-5" />
            </div>
            <h2 className="text-base font-black text-slate-800">
              Class Teacher Assignment Disabled
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Second Language departments ({currentDepartment.name || 'Language Department'}) manage HOD &amp; Subject Teacher workflows directly without degree batch Class Teacher assignments.
            </p>
          </div>
        ) : (
        <>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
              COHORT CONTINUITY GOVERNANCE
            </p>
            <h2 className="text-lg font-black text-slate-900 tracking-tight mt-0.5">
              Batch-Level Class Teacher Assignment
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              A Class Teacher stays assigned to their admission cohort automatically as Admin
              enables new semesters. Update only when a formal reassignment is needed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/70">
              <button
                type="button"
                onClick={() => handleScopeChange('ACTIVE')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  batchScope === 'ACTIVE'
                    ? 'bg-[#085447] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Active Batches ({activeBatches.length})</span>
              </button>
              <button
                type="button"
                onClick={() => handleScopeChange('PREVIOUS')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  batchScope === 'PREVIOUS'
                    ? 'bg-[#085447] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Previous Batches ({previousBatches.length})</span>
              </button>
            </div>

            <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200/60">
              {badgeMetrics}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Filter by admission batch"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="bg-transparent outline-none cursor-pointer font-bold text-slate-800"
              >
                <option value="ALL">
                  {batchScope === 'PREVIOUS' ? 'All Previous Batches' : 'All Active Batches'}
                </option>
                {batchFilterOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    Batch: {yr}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-50/70 border border-teal-200/80 rounded-xl text-xs font-bold text-teal-900">
              <Building className="w-3.5 h-3.5 text-teal-700" />
              <span>
                Department:{' '}
                {currentDepartment.name
                  ? `${currentDepartment.name}${currentDepartment.code ? ` (${currentDepartment.code})` : ''}`
                  : currentDepartment.code || 'Assigned Department'}
              </span>
            </div>

            <select
              aria-label="Filter by assignment status"
              value={selectedStatusFilter}
              onChange={(e) => setSelectedStatusFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All assignments</option>
              <option value="ASSIGNED">Assigned Only</option>
              <option value="UNASSIGNED">Unassigned Only</option>
            </select>
          </div>
        </div>

        <div className="border border-slate-100 rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Admission Batch</th>
                <th className="py-3 px-4">Active Semesters</th>
                <th className="py-3 px-4 text-center">Students</th>
                <th className="py-3 px-4">Class Teacher</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right pr-4">
                  {batchScope === 'PREVIOUS' ? 'Record' : 'Action'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredBatches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 font-medium">
                    {batchScope === 'PREVIOUS'
                      ? `No previous or archived batches found for ${currentDepartment.name || 'this department'}.`
                      : `No active cohorts found for ${currentDepartment.name || 'this department'}.`}
                  </td>
                </tr>
              ) : (
                filteredBatches.map((b) => {
                  const isAssigned = b.status === 'Assigned';

                  return (
                    <tr key={b.batch_key} className="hover:bg-slate-50/60 transition">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-slate-900 text-[13px]">
                            {b.course_code} · Batch {b.academic_year_name}
                          </p>
                          {b.is_current && !b.is_archived && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                              Current
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 font-normal mt-0.5">
                          {b.course_name || b.course_code}
                          {b.year_number ? ` · Year ${b.year_number}` : ''}
                        </p>
                      </td>

                      <td className="py-3.5 px-4">
                        {b.enabled_semesters.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {b.enabled_semesters.map((sem) => (
                              <span
                                key={sem}
                                className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200/60"
                              >
                                Sem {sem}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-normal">
                            {b.is_archived ? 'Completed cohort' : 'No semester enabled yet'}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center font-bold text-slate-900 text-sm">
                        {b.student_count}
                      </td>

                      <td className="py-3.5 px-4">
                        {isAssigned && b.assigned_teacher ? (
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-800 font-black text-xs flex items-center justify-center shrink-0">
                              {b.assigned_teacher.initials}
                            </div>
                            <div>
                              <p className="font-bold text-slate-900 text-xs leading-tight">
                                {b.assigned_teacher.name}
                              </p>
                              <p className="text-[10.5px] text-slate-400 leading-tight mt-0.5">
                                {b.assigned_teacher.designation}
                                {b.assigned_teacher.employee_id
                                  ? ` · ${b.assigned_teacher.employee_id}`
                                  : ''}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <p className="font-bold text-slate-700 text-xs">Unassigned</p>
                            <p className="text-[10.5px] text-slate-400">
                              No class teacher assigned
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            b.is_archived
                              ? 'bg-slate-100 text-slate-700 border border-slate-200'
                              : b.approval_status === 'PENDING'
                              ? 'bg-amber-50 text-amber-800 border border-amber-300'
                              : isAssigned
                              ? 'bg-teal-50 text-teal-800 border border-teal-200/70'
                              : 'bg-amber-50 text-amber-800 border border-amber-200/70'
                          }`}
                        >
                          {b.is_archived ? 'Archived' : b.status}
                        </span>
                        {b.approval_status === 'PENDING' && b.pending_faculty_name && (
                          <p className="text-[10px] text-amber-700 mt-0.5 font-semibold">
                            Requested: {b.pending_faculty_name}
                          </p>
                        )}
                        <p className="text-[10px] text-slate-400 mt-1 font-normal">
                          {b.assigned_date}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 text-right pr-4">
                        {b.is_archived ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold">
                            <History className="w-3 h-3" />
                            Historical
                          </span>
                        ) : isReadOnlyMode ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold">
                            View Only
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOpenAssignModal(b)}
                            className="px-3.5 py-1.5 bg-[#0d9488] hover:bg-[#0f766e] text-white font-bold rounded-lg text-xs transition shadow-2xs cursor-pointer inline-flex items-center gap-1"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>{isAssigned ? 'Change teacher' : 'Assign teacher'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        </>
        )}
      </div>

      {modalOpen && selectedBatch && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {selectedBatch.assigned_teacher
                    ? 'Change Batch Class Teacher'
                    : 'Assign Batch Class Teacher'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  {selectedBatch.course_code} · Batch {selectedBatch.academic_year_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignment} className="space-y-4 text-xs">
              {isSelectedBatchLiterature && (
                <div>
                  <label className="font-bold text-slate-700 block mb-1.5">
                    Choose Another Department / Counterpart Stream
                  </label>
                  <select
                    value={selectedSourceStream}
                    onChange={(e) => setSelectedSourceStream(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800 cursor-pointer"
                  >
                    <option value="COMM_ENGLISH">
                      BA Communicative English (Counterpart Stream · Routes for Approval)
                    </option>
                    <option value="LITERATURE">
                      BA Literature (Direct Same-Stream Assignment)
                    </option>
                  </select>
                  <p className="mt-1 text-[10.5px] text-slate-500">
                    Scoped strictly to counterpart streams under this HOD account (unrelated departments are excluded).
                  </p>
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 block mb-1.5">
                  {isSelectedBatchLiterature && selectedSourceStream === 'COMM_ENGLISH'
                    ? 'Select BA Communicative English Faculty Member *'
                    : `Select ${currentDepartment.name || currentDepartment.code || ''} Faculty Member *`}
                </label>
                <select
                  required
                  value={selectedFacultyId}
                  onChange={(e) => setSelectedFacultyId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800 cursor-pointer"
                >
                  <option value="">-- Choose Faculty --</option>
                  {facultyList.length === 0 ? (
                    <option value="" disabled>
                      No teachers found in department
                    </option>
                  ) : (
                    facultyList.map((f) => {
                      const id = f.id || f.user_id;
                      const name = f.full_name || f.name || f.username;
                      const desig = f.designation || 'Teacher';
                      return (
                        <option key={id} value={id}>
                          {name} ({desig})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              <div className="p-3 bg-teal-50 border border-teal-100 rounded-xl text-[11px] text-teal-800 leading-relaxed">
                <span className="font-bold block mb-0.5">
                  Cohort Continuity &amp; History Preservation:
                </span>
                Reassigning this batch updates all active and future semesters for{' '}
                <strong>Batch {selectedBatch.academic_year_name}</strong> while preserving every
                existing student record, attendance log, and internal mark.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedFacultyId}
                  className="px-5 py-2 bg-[#085447] hover:bg-[#064237] disabled:opacity-50 text-white font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Confirm Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
