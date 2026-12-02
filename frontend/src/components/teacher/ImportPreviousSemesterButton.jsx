import React, { useState, useMemo, useRef } from 'react';
import {
  UserPlus,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
  CopyCheck,
  UserCog,
  ArrowRight,
  ArrowLeft,
  Search,
  Edit3,
  Trash2,
  Check,
  Info,
  Save,
  Loader2,
  Eye,
  EyeOff,
  Lock,
} from 'lucide-react';
import api from '../../api/client';
import { teacherService } from '../../api/teacherService';

export default function ImportPreviousSemesterButton({
  targetClassId,
  targetSemester,
  pendingSemesters = [],
  onImportSuccess,
}) {
  const [importing, setImporting] = useState(false);
  const [loadingSources, setLoadingSources] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [step, setStep] = useState('options'); // 'options' | 'customize'

  const [sources, setSources] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [availableTargetSems, setAvailableTargetSems] = useState([]);
  const [selectedTargetMode, setSelectedTargetMode] = useState(''); // 'ALL' or semester string e.g. '4'
  const [targetInfo, setTargetInfo] = useState({ name: '', batch: '' });

  // Customize step state
  const [editableStudents, setEditableStudents] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [editedMap, setEditedMap] = useState({});
  const [editingRowId, setEditingRowId] = useState(null);
  const [editDraft, setEditDraft] = useState({ roll_number: '', full_name: '', phone: '' });
  const [searchQuery, setSearchQuery] = useState('');

  // Nested Full 4-Section Add New Student Modal
  const initialAddForm = {
    full_name: '',
    admission_number: '',
    register_number: '',
    roll_number: '',
    apaar_id: '',
    government_id: '',
    date_of_birth: '',
    gender: 'Male',
    email: '',
    password: '',
    confirm_password: '',
    phone: '',
    emergency_contact: '',
    address: '',
    father_name: '',
    mother_name: '',
    guardian_name: '',
    guardian_relationship: 'Father',
    guardian_phone: '',
    guardian_email: '',
  };
  const [isAddStudentOpen, setIsAddStudentOpen] = useState(false);
  const [addFormData, setAddFormData] = useState(initialAddForm);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [feedback, setFeedback] = useState(null);
  const lockRef = useRef(false);

  // Enabled ONLY when Admin has enabled at least one semester that has NOT been imported yet
  const hasPendingImports = Array.isArray(pendingSemesters) && pendingSemesters.length > 0;
  const isButtonDisabled = importing || !targetClassId || !hasPendingImports;

  const computedAge = useMemo(() => {
    if (!addFormData.date_of_birth) return null;
    const birth = new Date(addFormData.date_of_birth);
    if (isNaN(birth.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    return age >= 0 ? age : null;
  }, [addFormData.date_of_birth]);

  const selectedSource = useMemo(() => {
    return sources.find((s) => String(s.id) === String(selectedSourceId)) || sources[0] || null;
  }, [sources, selectedSourceId]);

  const resolvedTargetSemesters = useMemo(() => {
    if (selectedTargetMode === 'ALL') return availableTargetSems;
    if (selectedTargetMode && !isNaN(Number(selectedTargetMode))) {
      return [Number(selectedTargetMode)];
    }
    return availableTargetSems.length > 0 ? [availableTargetSems[0]] : [];
  }, [selectedTargetMode, availableTargetSems]);

  const targetSemLabel = useMemo(() => {
    if (resolvedTargetSemesters.length === 0) return `Semester ${targetSemester || ''}`;
    if (resolvedTargetSemesters.length === 1) return `Semester ${resolvedTargetSemesters[0]}`;
    return resolvedTargetSemesters.map((s) => `Sem ${s}`).join(', ');
  }, [resolvedTargetSemesters, targetSemester]);

  const loadSourceStudents = (src) => {
    const list = Array.isArray(src?.students) ? src.students : [];
    setEditableStudents(list);
    setSelectedIds(new Set(list.map((s) => String(s.student_id))));
    setEditedMap({});
    setEditingRowId(null);
    setSearchQuery('');
  };

  const openImportModal = async () => {
    if (isButtonDisabled) return;
    setFeedback(null);
    setStep('options');
    setIsModalOpen(true);

    try {
      setLoadingSources(true);
      const res = await api.get('/students/enrollments/promotion-sources/', {
        params: {
          target_class_id: targetClassId,
          target_semester: targetSemester || undefined,
        },
      });

      const targetBatch = res.data?.target_batch_name || '';
      const rawList = Array.isArray(res.data?.sources) ? res.data.sources : [];
      const list = targetBatch
        ? rawList.filter((s) => s.batch_name === targetBatch)
        : rawList;

      const serverPending = Array.isArray(res.data?.pending_target_semesters)
        ? res.data.pending_target_semesters.map(Number)
        : pendingSemesters.map(Number);

      setSources(list);
      setAvailableTargetSems(serverPending);
      setTargetInfo({
        name: res.data?.target_class_name || '',
        batch: targetBatch,
      });

      if (targetSemester && serverPending.includes(Number(targetSemester))) {
        setSelectedTargetMode(String(targetSemester));
      } else if (serverPending.length > 1) {
        setSelectedTargetMode('ALL');
      } else if (serverPending.length === 1) {
        setSelectedTargetMode(String(serverPending[0]));
      } else {
        setSelectedTargetMode('');
      }

      if (list.length > 0) {
        setSelectedSourceId(String(list[0].id));
        loadSourceStudents(list[0]);
      } else {
        setSelectedSourceId('');
        setEditableStudents([]);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.detail || 'Failed to load previous semester cohorts.',
      });
      setIsModalOpen(false);
    } finally {
      setLoadingSources(false);
    }
  };

  const handleConfirmImport = async (customMode = false) => {
    if (lockRef.current || importing || !selectedSource || resolvedTargetSemesters.length === 0) return;

    if (!navigator.onLine) {
      setFeedback({
        type: 'error',
        text: 'No internet connection! Student import was NOT saved.',
      });
      return;
    }

    lockRef.current = true;
    setImporting(true);
    setFeedback(null);

    try {
      const payload = {
        target_class_id: targetClassId,
        source_class_id: selectedSource.id,
        target_semesters: resolvedTargetSemesters,
      };

      if (customMode) {
        payload.selected_student_ids = Array.from(selectedIds);
        payload.edited_students = editedMap;
      }

      const res = await api.post('/students/enrollments/promote-cohort/', payload, {
        timeout: 15000,
      });

      if (res.status === 200) {
        setIsModalOpen(false);
        setFeedback({
          type: 'success',
          text: res.data?.message || 'Cohort students imported successfully.',
        });
        setTimeout(() => setFeedback(null), 6000);
        if (typeof onImportSuccess === 'function') {
          await onImportSuccess(res.data);
        }
      }
    } catch (err) {
      const isOffline = !navigator.onLine || err.message === 'Network Error';
      const isTimeout = err.code === 'ECONNABORTED';
      const msg = isOffline
        ? 'Network connection lost! Student import failed and was NOT saved.'
        : isTimeout
        ? 'Network is very slow (Timeout). Please refresh the roster to verify.'
        : err.response?.data?.detail || 'Failed to import students from previous semester.';

      setFeedback({ type: 'error', text: msg });
    } finally {
      lockRef.current = false;
      setImporting(false);
    }
  };

  const handleCreateNewStudentInList = async (e) => {
    e.preventDefault();
    setFormErrors({});

    const clientErrors = {};
    if (!addFormData.password || addFormData.password.length < 6) {
      clientErrors.password = ['Password must be at least 6 characters long.'];
    }
    if (addFormData.password !== addFormData.confirm_password) {
      clientErrors.confirm_password = ['Password and Confirm Password do not match.'];
    }
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      return;
    }

    setIsSubmittingAdd(true);
    try {
      const res = await teacherService.addStudent({
        full_name: addFormData.full_name.trim(),
        admission_number: addFormData.admission_number.trim(),
        register_number: addFormData.register_number.trim() || null,
        roll_number: addFormData.roll_number.trim(),
        apaar_id: addFormData.apaar_id.trim() || null,
        government_id: addFormData.government_id.trim() || null,
        date_of_birth: addFormData.date_of_birth || null,
        gender: addFormData.gender,
        email: addFormData.email.trim().toLowerCase(),
        password: addFormData.password,
        confirm_password: addFormData.confirm_password,
        phone: addFormData.phone.trim(),
        emergency_contact: addFormData.emergency_contact.trim(),
        address: addFormData.address.trim(),
        father_name: addFormData.father_name.trim(),
        mother_name: addFormData.mother_name.trim(),
        guardian_name: (
          addFormData.guardian_name ||
          addFormData.father_name ||
          addFormData.mother_name
        ).trim(),
        guardian_relationship: addFormData.guardian_relationship,
        guardian_phone: addFormData.guardian_phone.trim(),
        guardian_email: addFormData.guardian_email.trim().toLowerCase(),
      });

      const newSid = String(res.student_id || res.id || Date.now());
      const newRow = {
        student_id: newSid,
        roll_number: addFormData.roll_number.trim().toUpperCase(),
        admission_number: addFormData.admission_number.trim().toUpperCase(),
        full_name: addFormData.full_name.trim(),
        phone: addFormData.phone.trim() || '—',
        email: addFormData.email.trim().toLowerCase(),
        attendance_percentage: 0,
        has_shortage: false,
        academic_status: 'ACTIVE',
      };

      setEditableStudents((prev) => [...prev, newRow]);
      setSelectedIds((prev) => new Set([...prev, newSid]));
      setIsAddStudentOpen(false);
      setAddFormData(initialAddForm);
      setShowPassword(false);
      setShowConfirmPassword(false);
    } catch (err) {
      if (err.response?.data?.errors) {
        setFormErrors(err.response.data.errors);
      } else {
        setFormErrors({
          non_field_errors: [
            err.response?.data?.detail || 'Failed to register student. Please check inputs.',
          ],
        });
      }
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  const filteredEditableStudents = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return editableStudents;
    return editableStudents.filter(
      (s) =>
        (s.full_name || '').toLowerCase().includes(q) ||
        (s.admission_number || '').toLowerCase().includes(q) ||
        (s.roll_number || '').toLowerCase().includes(q)
    );
  }, [editableStudents, searchQuery]);

  const toggleSelectAll = () => {
    if (selectedIds.size === editableStudents.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(editableStudents.map((s) => String(s.student_id))));
    }
  };

  const toggleRowSelect = (sid) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      return next;
    });
  };

  const startRowEdit = (st) => {
    setEditingRowId(String(st.student_id));
    setEditDraft({
      roll_number: st.roll_number || '',
      full_name: st.full_name || '',
      phone: st.phone || '',
    });
  };

  const saveRowEdit = (sid) => {
    setEditableStudents((prev) =>
      prev.map((s) =>
        String(s.student_id) === sid
          ? {
              ...s,
              roll_number: editDraft.roll_number.toUpperCase().trim() || s.roll_number,
              full_name: editDraft.full_name.trim() || s.full_name,
              phone: editDraft.phone.trim(),
            }
          : s
      )
    );
    setEditedMap((prev) => ({
      ...prev,
      [sid]: {
        roll_number: editDraft.roll_number.toUpperCase().trim(),
        full_name: editDraft.full_name.trim(),
        phone: editDraft.phone.trim(),
      },
    }));
    setEditingRowId(null);
  };

  const removeRow = (sid) => {
    setEditableStudents((prev) => prev.filter((s) => String(s.student_id) !== sid));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(sid);
      return next;
    });
  };

  const passwordsMatch =
    addFormData.password.length > 0 &&
    addFormData.confirm_password.length > 0 &&
    addFormData.password === addFormData.confirm_password;

  return (
    <div className="inline-flex flex-col items-end gap-1.5">
      <button
        type="button"
        onClick={openImportModal}
        disabled={isButtonDisabled}
        title={
          !hasPendingImports
            ? 'All Admin-enabled semesters already have students imported. Will enable automatically when Admin unlocks the next semester.'
            : `Import students into ${pendingSemesters.map((s) => `Sem ${s}`).join(', ')}`
        }
        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition shadow-xs ${
          isButtonDisabled
            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
            : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 cursor-pointer'
        }`}
      >
        {!hasPendingImports ? (
          <>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>All Enabled Semesters Imported</span>
          </>
        ) : (
          <>
            <UserPlus className="w-3.5 h-3.5" />
            <span>
              Import from Previous Semester ({pendingSemesters.map((s) => `Sem ${s}`).join(', ')})
            </span>
          </>
        )}
      </button>

      {feedback && (
        <div
          className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Main Import Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-fadeIn text-left flex flex-col max-h-[90vh]">
            {/* Dark Teal Header Banner */}
            <div className="bg-[#085447] text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold leading-snug">
                    Import Students from Previous Semester
                  </h3>
                  <p className="text-[11px] text-teal-100 mt-0.5">
                    {selectedSource
                      ? `Source: ${selectedSource.short_name} · ${selectedSource.enrolled_count} Eligible Students → Target: ${targetSemLabel}`
                      : `Target: ${targetInfo.name || 'Current Cohort'}`}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {loadingSources ? (
                <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
                  <span>Loading eligible students and enabled target semesters...</span>
                </div>
              ) : sources.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <p className="font-bold">No Populated Semester Roster Found Yet</p>
                  <p className="text-[11px] leading-relaxed">
                    Add your current semester students first using the <strong>Add Student</strong>{' '}
                    button. Once added, you can import them into any other Admin-enabled semester.
                  </p>
                </div>
              ) : step === 'options' ? (
                <>
                  {/* Target & Source Semester Selectors */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Source Semester (Existing Students):
                      </label>
                      <select
                        value={selectedSourceId}
                        onChange={(e) => {
                          setSelectedSourceId(e.target.value);
                          const found = sources.find((s) => String(s.id) === e.target.value);
                          if (found) loadSourceStudents(found);
                        }}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none focus:border-[#085447]"
                      >
                        {sources.map((src) => (
                          <option key={src.id} value={src.id}>
                            {src.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Import Into Target Semester(s):
                      </label>
                      <select
                        value={selectedTargetMode}
                        onChange={(e) => setSelectedTargetMode(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-teal-300 rounded-xl font-bold text-[#085447] outline-none focus:border-[#085447]"
                      >
                        {availableTargetSems.length > 1 && (
                          <option value="ALL">
                            All Pending Enabled Semesters (
                            {availableTargetSems.map((s) => `Sem ${s}`).join(', ')})
                          </option>
                        )}
                        {availableTargetSems.map((sem) => (
                          <option key={sem} value={sem}>
                            Semester {sem} (Year {Math.ceil(sem / 2)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Green Info Alert Box */}
                  <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-start gap-2.5 text-xs text-emerald-950">
                    <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Roster Found:{' '}
                      <strong className="text-emerald-800">{selectedSource?.short_name}</strong> has{' '}
                      <strong>{selectedSource?.enrolled_count} enrolled students</strong>. Choose
                      whether to import the exact same student list into{' '}
                      <strong>{targetSemLabel}</strong> or customize the roster before importing.
                    </p>
                  </div>

                  {/* Two Choice Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                    {/* Card 1: Same as Previous Semester */}
                    <div
                      onClick={() => handleConfirmImport(false)}
                      className="p-5 rounded-2xl border-2 border-slate-200 hover:border-[#085447] bg-white hover:bg-teal-50/20 transition cursor-pointer flex flex-col justify-between space-y-4 group"
                    >
                      <div className="space-y-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                          <CopyCheck className="w-5 h-5" />
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-bold text-slate-900">
                            Same as Previous Semester
                          </h4>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                            {selectedSource?.enrolled_count} Students
                          </span>
                        </div>

                        <p className="text-xs text-slate-500 leading-relaxed">
                          Directly import all <strong>{selectedSource?.enrolled_count} students</strong>{' '}
                          from {selectedSource?.short_name} into <strong>{targetSemLabel}</strong>{' '}
                          with existing roll numbers, admission numbers, and contact records intact.
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-[#085447] group-hover:translate-x-0.5 transition">
                        <span>
                          {importing
                            ? 'Importing Students...'
                            : `Import All ${selectedSource?.enrolled_count} Students Now`}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </div>
                    </div>

                    {/* Card 2: Make Changes Before Import */}
                    <div
                      onClick={() => setStep('customize')}
                      className="p-5 rounded-2xl border-2 border-slate-200 hover:border-indigo-600 bg-white hover:bg-indigo-50/20 transition cursor-pointer flex flex-col justify-between space-y-4 group"
                    >
                      <div className="space-y-3">
                        <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                          <UserCog className="w-5 h-5" />
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-bold text-slate-900">
                            Make Changes Before Import
                          </h4>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                            Edit / Delete / Add
                          </span>
                        </div>

                        <p className="text-xs text-slate-500 leading-relaxed">
                          Review the {selectedSource?.enrolled_count}-student list —{' '}
                          <strong>delete discontinued students</strong>,{' '}
                          <strong>edit roll/contact details</strong>, or{' '}
                          <strong>add transfer/re-admission students</strong> before finalizing.
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-indigo-700 group-hover:translate-x-0.5 transition">
                        <span>Customize {selectedSource?.enrolled_count}-Student List</span>
                        <ArrowRight className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                /* Step 2: Customize Student List */
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Customize Student List ({selectedIds.size} of {editableStudents.length}{' '}
                        selected for {targetSemLabel})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Edit student details, delete discontinued students, or add new transfer
                        students.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <input
                          type="text"
                          placeholder="Search student or adm no..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setFormErrors({});
                          setIsAddStudentOpen(true);
                        }}
                        className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer shadow-xs"
                      >
                        + Add New Student
                      </button>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[340px]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-[10px] font-bold text-slate-400 uppercase sticky top-0 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 w-8">
                            <input
                              type="checkbox"
                              checked={
                                editableStudents.length > 0 &&
                                selectedIds.size === editableStudents.length
                              }
                              onChange={toggleSelectAll}
                              className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                            />
                          </th>
                          <th className="py-2.5 px-2.5">Roll</th>
                          <th className="py-2.5 px-2.5">Admission No</th>
                          <th className="py-2.5 px-2.5">Student Name</th>
                          <th className="py-2.5 px-2.5">Contact</th>
                          <th className="py-2.5 px-2.5">Status</th>
                          <th className="py-2.5 px-2.5 text-right pr-3">Edit / Delete</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredEditableStudents.map((st) => {
                          const sid = String(st.student_id);
                          const isChecked = selectedIds.has(sid);
                          const isEditing = editingRowId === sid;
                          return (
                            <tr
                              key={sid}
                              className={isChecked ? 'bg-white' : 'bg-slate-50/60 opacity-60'}
                            >
                              <td className="py-2.5 px-3">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleRowSelect(sid)}
                                  className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                                />
                              </td>
                              <td className="py-2.5 px-2.5 font-mono font-bold text-slate-700">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editDraft.roll_number}
                                    onChange={(e) =>
                                      setEditDraft({ ...editDraft, roll_number: e.target.value })
                                    }
                                    className="w-14 px-1.5 py-1 border border-teal-400 rounded text-xs font-mono"
                                  />
                                ) : (
                                  st.roll_number
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 font-mono text-slate-500">
                                {st.admission_number}
                              </td>
                              <td className="py-2.5 px-2.5 font-bold text-slate-900">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editDraft.full_name}
                                    onChange={(e) =>
                                      setEditDraft({ ...editDraft, full_name: e.target.value })
                                    }
                                    className="w-full px-2 py-1 border border-teal-400 rounded text-xs"
                                  />
                                ) : (
                                  st.full_name
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-slate-600">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editDraft.phone}
                                    onChange={(e) =>
                                      setEditDraft({ ...editDraft, phone: e.target.value })
                                    }
                                    className="w-28 px-2 py-1 border border-teal-400 rounded text-xs"
                                  />
                                ) : (
                                  st.phone || '—'
                                )}
                              </td>
                              <td className="py-2.5 px-2.5">
                                {st.has_shortage ? (
                                  <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                    At risk
                                  </span>
                                ) : (
                                  <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    Good standing
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-right pr-3">
                                <div className="inline-flex items-center gap-1.5">
                                  {isEditing ? (
                                    <button
                                      type="button"
                                      onClick={() => saveRowEdit(sid)}
                                      className="p-1 bg-emerald-50 text-emerald-700 rounded hover:bg-emerald-100 cursor-pointer"
                                      title="Save edit"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => startRowEdit(st)}
                                      className="p-1 text-slate-400 hover:text-teal-700 rounded hover:bg-slate-100 cursor-pointer"
                                      title="Edit student details"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => removeRow(sid)}
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 cursor-pointer"
                                    title="Remove discontinued student"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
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
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
              {step === 'customize' ? (
                <button
                  type="button"
                  onClick={() => setStep('options')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Options
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Target Class: <strong>{targetInfo.name || 'Assigned Cohort'}</strong>
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>

                {step === 'customize' && (
                  <button
                    type="button"
                    disabled={importing || selectedIds.size === 0 || resolvedTargetSemesters.length === 0}
                    onClick={() => handleConfirmImport(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold disabled:opacity-50 cursor-pointer shadow-xs"
                  >
                    {importing ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      Import {selectedIds.size} Students to {targetSemLabel}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full 4-Section Add New Student Modal */}
      {isAddStudentOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-fadeIn text-left">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-teal-800" />
                  Add &amp; Activate New Student
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Directly enrolls transfer/new student into{' '}
                  <strong className="text-slate-700">{targetInfo.name || 'your class'}</strong>{' '}
                  with full profile and active portal login credentials.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddStudentOpen(false)}
                className="p-1.5 hover:bg-slate-200 rounded-full text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleCreateNewStudentInList}
              className="p-6 space-y-5 max-h-[80vh] overflow-y-auto"
            >
              {formErrors?.non_field_errors && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {formErrors.non_field_errors.join(' ')}
                </div>
              )}

              {/* Section 1: Portal Login Credentials */}
              <div className="bg-teal-50/40 p-4 rounded-2xl border border-teal-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-teal-800" />
                    <h4 className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                      Portal Login Credentials
                    </h4>
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-md border border-teal-200">
                    Email = Login Username
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Student Email (Username) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="student@college.edu"
                      value={addFormData.email}
                      onChange={(e) => setAddFormData({ ...addFormData, email: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.email && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.email.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Min 6 characters"
                        value={addFormData.password}
                        onChange={(e) =>
                          setAddFormData({ ...addFormData, password: e.target.value })
                        }
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Confirm Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Re-enter password"
                        value={addFormData.confirm_password}
                        onChange={(e) =>
                          setAddFormData({ ...addFormData, confirm_password: e.target.value })
                        }
                        className={`w-full pl-3 pr-8 py-2 bg-white border rounded-xl outline-none font-medium text-slate-900 ${
                          addFormData.confirm_password && !passwordsMatch
                            ? 'border-rose-400 focus:border-rose-500'
                            : passwordsMatch
                            ? 'border-emerald-400 focus:border-emerald-600'
                            : 'border-slate-200 focus:border-teal-700'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Academic & Exam Identity */}
              <div>
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Official Academic &amp; Exam Identity
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Aditi Sharma"
                      value={addFormData.full_name}
                      onChange={(e) => setAddFormData({ ...addFormData, full_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Admission Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. ADM-P-BE4095"
                      value={addFormData.admission_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          admission_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Roll Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 53"
                      value={addFormData.roll_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          roll_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      University Register Number
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 250021098"
                      value={addFormData.register_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          register_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">APAAR ID</label>
                      <span className="text-[10px] text-teal-800 font-bold bg-teal-50 px-1.5 py-0.5 rounded">
                        12 Digits
                      </span>
                    </div>
                    <input
                      type="text"
                      maxLength={20}
                      placeholder="e.g. 123456789012"
                      value={addFormData.apaar_id}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          apaar_id: e.target.value.replace(/\s+/g, ''),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Government ID (National ID)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 12-digit ID"
                      value={addFormData.government_id}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, government_id: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Personal & Contact Details */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Personal &amp; Contact Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">Date of Birth</label>
                      {computedAge !== null && (
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          Age: {computedAge} yrs
                        </span>
                      )}
                    </div>
                    <input
                      type="date"
                      value={addFormData.date_of_birth}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, date_of_birth: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Gender</label>
                    <select
                      value={addFormData.gender}
                      onChange={(e) => setAddFormData({ ...addFormData, gender: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Student Phone</label>
                    <input
                      type="text"
                      placeholder="10-digit mobile number"
                      value={addFormData.phone}
                      onChange={(e) => setAddFormData({ ...addFormData, phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Emergency Contact
                    </label>
                    <input
                      type="text"
                      placeholder="Alternate phone number"
                      value={addFormData.emergency_contact}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, emergency_contact: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-700 font-semibold mb-1">
                      Permanent Address
                    </label>
                    <input
                      type="text"
                      placeholder="House name, street, city, PIN"
                      value={addFormData.address}
                      onChange={(e) => setAddFormData({ ...addFormData, address: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Parent / Guardian Details */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Parent / Guardian Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Father&apos;s Name
                    </label>
                    <input
                      type="text"
                      placeholder="Father's full name"
                      value={addFormData.father_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, father_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Mother&apos;s Name
                    </label>
                    <input
                      type="text"
                      placeholder="Mother's full name"
                      value={addFormData.mother_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, mother_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Primary Guardian Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Rajesh Sharma"
                      value={addFormData.guardian_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Relationship</label>
                    <select
                      value={addFormData.guardian_relationship}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_relationship: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Father">Father</option>
                      <option value="Mother">Mother</option>
                      <option value="Guardian">Guardian</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Guardian Phone
                    </label>
                    <input
                      type="text"
                      placeholder="Guardian mobile number"
                      value={addFormData.guardian_phone}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_phone: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Guardian Email
                    </label>
                    <input
                      type="email"
                      placeholder="guardian@example.com"
                      value={addFormData.guardian_email}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_email: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 bg-slate-50 -mx-6 -mb-6 mt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsAddStudentOpen(false)}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmittingAdd || (addFormData.confirm_password.length > 0 && !passwordsMatch)
                  }
                  className="px-5 py-2 bg-teal-800 hover:bg-teal-900 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingAdd ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Creating Account &amp; Enrolling...
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      Register &amp; Activate Student
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}