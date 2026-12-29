import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Building2,
  UserCheck,
  RefreshCw,
  Plus,
  Edit2,
  Trash2,
  X,
  Globe,
  Search,
  Users,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  GraduationCap,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import DepartmentHubCards from '../../components/principal/DepartmentHubCards';
import PrincipalHodScopeProvider from '../../components/principal/dept/PrincipalHodScopeProvider';
import DeptFacultySection from '../../components/principal/dept/DeptFacultySection';
import DeptStudentsSection from '../../components/principal/dept/DeptStudentsSection';
import DeptHubSectionView from '../../components/principal/dept/DeptHubSectionView';

function normalizeLevel(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
}

export default function PrincipalDepartments({ academicYear = '2026-27' }) {
  const [academicLevel, setAcademicLevel] = useState('UG'); // 'UG' | 'PG'

  const [hodRoster, setHodRoster] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [languagePresets, setLanguagePresets] = useState([]);
  const [assignableCandidates, setAssignableCandidates] = useState([]);

  const [activeDepartment, setActiveDepartment] = useState(null);
  const [activeDeptSection, setActiveDeptSection] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL'); // ALL | STANDARD | ENGLISH | OTHER_LANGUAGE

  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Add Department / Other Language Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [deptForm, setDeptForm] = useState({
    name: '',
    code: '',
    description: '',
    department_type: 'STANDARD',
    academic_level: 'UG',
  });
  const [customLangMode, setCustomLangMode] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');

  // Assign & Approve HOD Modal
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignForm, setAssignForm] = useState({
    academic_level: 'UG',
    category: 'STANDARD',
    department_id: '',
    user_id: '',
  });
  const [assignNewLangOpen, setAssignNewLangOpen] = useState(false);
  const [assignNewLang, setAssignNewLang] = useState({ name: '', code: '' });
  const [assignLoading, setAssignLoading] = useState(false);
  const [assignError, setAssignError] = useState('');

  // Edit Department Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({
    department_id: '',
    name: '',
    code: '',
    department_type: 'STANDARD',
    academic_level: 'UG',
    hod_user_id: '',
    current_hod_label: '',
  });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState('');

  // Delete Department Confirmation Modal
  const [deleteConfirmDept, setDeleteConfirmDept] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const classifyDeptKind = (dept) => {
    if (dept?.is_english_department) return 'ENGLISH';
    if (dept?.is_second_language_department || dept?.is_language_department) {
      return 'OTHER_LANGUAGE';
    }
    return 'STANDARD';
  };

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });

      const query = { academic_level: academicLevel, academic_year: academicYear };

      const [hods, depts, langRes] = await Promise.all([
        principalService.getHODs(query).catch(() => principalService.getHODs().catch(() => ({}))),
        principalService
          .getDepartments(query)
          .catch(() => principalService.getDepartments().catch(() => [])),
        principalService.getLanguageDepartments(query).catch(() => ({})),
      ]);

      const validHods = Array.isArray(hods) ? hods : hods?.departments || [];
      const validDepts = Array.isArray(depts) ? depts.filter((d) => d.is_active !== false) : [];
      const validCandidates = Array.isArray(hods?.assignable_candidates)
        ? hods.assignable_candidates
        : [];
      const presets = Array.isArray(langRes?.presets) ? langRes.presets : [];

      setHodRoster(validHods);
      setDepartments(validDepts);
      setAssignableCandidates(validCandidates);
      setLanguagePresets(presets);
    } catch (err) {
      console.error('Failed to load departments & HODs:', err);
      setFeedback({ type: 'error', message: 'Failed to load department and HOD records.' });
    } finally {
      setLoading(false);
    }
  }, [academicLevel, academicYear]);

  useEffect(() => {
    loadAll();
    setActiveDepartment(null);
    setActiveDeptSection(null);
  }, [loadAll]);

  const deptLevelMap = useMemo(() => {
    const map = new Map();
    departments.forEach((d) => {
      const lvl =
        normalizeLevel(d.academic_level || d.level || d.track) ||
        (String(d.code || '').toUpperCase().startsWith('M') &&
        ['MCA', 'MBA', 'MSW', 'MCOM', 'MA'].some((p) =>
          String(d.code || '').toUpperCase().startsWith(p)
        )
          ? 'PG'
          : 'UG');
      map.set(Number(d.id), lvl);
    });
    return map;
  }, [departments]);

  const departmentCards = useMemo(() => {
    const rosterById = new Map();
    hodRoster.forEach((item) => {
      const id = item.department_id ?? item.id;
      if (id !== undefined && id !== null) {
        rosterById.set(Number(id), item);
      }
    });

    const baseList =
      departments.length > 0
        ? departments.map((dept) => {
            const matched = rosterById.get(Number(dept.id)) || {};
            const kind = classifyDeptKind({ ...dept, ...matched });
            const level = deptLevelMap.get(Number(dept.id)) || 'UG';
            return {
              department_id: dept.id,
              department_name: dept.name || matched.department_name || 'Department',
              department_code: dept.code || matched.department_code || '',
              description: dept.description || matched.description || '',
              academic_level: level,
              is_archived: Boolean(dept.is_archived || matched.is_archived),
              batches_count: dept.batches_count ?? matched.batches_count ?? null,
              is_english_department: Boolean(
                dept.is_english_department || matched.is_english_department
              ),
              is_language_department: Boolean(
                dept.is_language_department || matched.is_language_department
              ),
              is_second_language_department: Boolean(
                dept.is_second_language_department || matched.is_second_language_department
              ),
              total_teachers: matched.total_teachers ?? dept.total_teachers ?? 0,
              total_students: matched.total_students ?? dept.total_students ?? null,
              hod: matched.hod || null,
              kind,
            };
          })
        : hodRoster.map((item) => ({
            ...item,
            department_id: item.department_id ?? item.id,
            academic_level: normalizeLevel(item.academic_level || item.level) || 'UG',
            kind: classifyDeptKind(item),
          }));

    const q = searchQuery.trim().toLowerCase();
    return baseList.filter((card) => {
      if (card.academic_level !== academicLevel) return false;
      const matchesType = typeFilter === 'ALL' || card.kind === typeFilter;
      if (!matchesType) return false;
      if (!q) return true;
      const hodName = card.hod?.full_name || card.hod?.username || '';
      return `${card.department_name} ${card.department_code} ${hodName} ${card.description}`
        .toLowerCase()
        .includes(q);
    });
  }, [departments, deptLevelMap, hodRoster, academicLevel, searchQuery, typeFilter]);

  const scopedCandidates = useMemo(() => {
    const targetLevel = assignForm.academic_level || academicLevel;
    return assignableCandidates.filter((cand) => {
      const candLevel =
        normalizeLevel(cand.academic_level || cand.level || cand.track) ||
        (cand.department_id ? deptLevelMap.get(Number(cand.department_id)) : null);
      // Strictly exclude candidates known to belong to the opposite level
      if (candLevel && candLevel !== targetLevel) return false;
      return true;
    });
  }, [assignableCandidates, assignForm.academic_level, academicLevel, deptLevelMap]);

  const otherLanguageDepts = useMemo(
    () => departmentCards.filter((d) => d.kind === 'OTHER_LANGUAGE'),
    [departmentCards]
  );

  const standardAndEngDepts = useMemo(
    () => departmentCards.filter((d) => d.kind !== 'OTHER_LANGUAGE'),
    [departmentCards]
  );

  const handleSelectLanguagePresetInAddModal = (preset) => {
    setCustomLangMode(false);
    setDeptForm((prev) => ({
      ...prev,
      department_type: 'SECOND_LANGUAGE',
      name: preset.default_name,
      code: preset.default_code,
    }));
  };

  const handleOpenAddModal = () => {
    setModalError('');
    setCustomLangMode(false);
    setDeptForm({
      name: '',
      code: '',
      description: '',
      department_type: 'STANDARD',
      academic_level: academicLevel,
    });
    setShowAddModal(true);
  };

  const handleCreateDepartment = async (e) => {
    e.preventDefault();
    setModalError('');
    if (!deptForm.name.trim() || !deptForm.code.trim()) {
      setModalError('Department Name and Code are required.');
      return;
    }

    try {
      setModalLoading(true);
      await principalService.createDepartment({
        name: deptForm.name.trim(),
        code: deptForm.code.trim().toUpperCase(),
        description: deptForm.description.trim(),
        department_type: deptForm.department_type,
        academic_level: deptForm.academic_level,
        is_language_department: deptForm.department_type !== 'STANDARD',
      });
      setShowAddModal(false);
      setDeptForm({
        name: '',
        code: '',
        description: '',
        department_type: 'STANDARD',
        academic_level: academicLevel,
      });
      setCustomLangMode(false);
      setFeedback({
        type: 'success',
        message: `${deptForm.academic_level} Department '${deptForm.code.trim().toUpperCase()}' created successfully.`,
      });
      await loadAll();
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Failed to create department.');
    } finally {
      setModalLoading(false);
    }
  };

  const handleOpenEditModal = (card) => {
    setEditError('');
    setEditForm({
      department_id: String(card.department_id),
      name: card.department_name || '',
      code: card.department_code || '',
      department_type:
        card.kind === 'ENGLISH'
          ? 'ENGLISH'
          : card.kind === 'OTHER_LANGUAGE'
          ? 'SECOND_LANGUAGE'
          : 'STANDARD',
      academic_level: card.academic_level || academicLevel,
      hod_user_id: card.hod?.id ? String(card.hod.id) : '',
      current_hod_label: card.hod
        ? `${card.hod.full_name || card.hod.username} (${card.hod.email || 'HOD'})`
        : '',
    });
    setShowEditModal(true);
  };

  const handleSubmitEditDepartment = async (e) => {
    e.preventDefault();
    setEditError('');
    if (!editForm.name.trim() || !editForm.code.trim()) {
      setEditError('Department Name and Code are required.');
      return;
    }

    try {
      setEditLoading(true);
      const res = await principalService.updateDepartment(editForm.department_id, {
        name: editForm.name.trim(),
        code: editForm.code.trim().toUpperCase(),
        department_type: editForm.department_type,
        academic_level: editForm.academic_level,
        is_language_department: editForm.department_type !== 'STANDARD',
        hod_user_id: editForm.hod_user_id || null,
      });
      setShowEditModal(false);
      setFeedback({
        type: 'success',
        message: res?.message || `Department '${editForm.name.trim()}' updated successfully.`,
      });
      await loadAll();
    } catch (err) {
      setEditError(
        err?.response?.data?.detail ||
          err?.response?.data?.error ||
          'Failed to update department.'
      );
    } finally {
      setEditLoading(false);
    }
  };

  const handleOpenDeleteModal = (card) => {
    setDeleteError('');
    setDeleteConfirmDept(card);
  };

  const handleConfirmDeleteDepartment = async () => {
    if (!deleteConfirmDept) return;
    setDeleteError('');
    try {
      setDeleteLoading(true);
      const res = await principalService.deleteDepartment(deleteConfirmDept.department_id);
      const deletedName = deleteConfirmDept.department_name;
      setDeleteConfirmDept(null);
      setFeedback({
        type: 'success',
        message: res?.message || `Department '${deletedName}' deleted successfully.`,
      });
      await loadAll();
    } catch (err) {
      setDeleteError(
        err?.response?.data?.detail ||
          err?.response?.data?.error ||
          'Cannot delete department because linked records exist.'
      );
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleOpenAssignModal = (deptCard = null) => {
    setAssignError('');
    setAssignNewLangOpen(false);
    setAssignNewLang({ name: '', code: '' });

    const targetLevel = deptCard?.academic_level || academicLevel;
    if (deptCard) {
      setAssignForm({
        academic_level: targetLevel,
        category: deptCard.kind === 'OTHER_LANGUAGE' ? 'OTHER_LANGUAGE' : 'STANDARD',
        department_id: String(deptCard.department_id),
        user_id: '',
      });
    } else {
      const firstDept = standardAndEngDepts[0] || otherLanguageDepts[0] || null;
      setAssignForm({
        academic_level: targetLevel,
        category: firstDept?.kind === 'OTHER_LANGUAGE' ? 'OTHER_LANGUAGE' : 'STANDARD',
        department_id: firstDept ? String(firstDept.department_id) : '',
        user_id: '',
      });
    }
    setShowAssignModal(true);
  };

  const handleCreateLanguageInAssignModal = async () => {
    setAssignError('');
    const cleanName = assignNewLang.name.trim();
    const cleanCode = assignNewLang.code.trim().toUpperCase();
    if (!cleanName || !cleanCode) {
      setAssignError('Language name and code are required.');
      return;
    }

    try {
      setAssignLoading(true);
      const deptName = cleanName.toLowerCase().includes('department')
        ? cleanName
        : `Department of ${cleanName}`;
      const res = await principalService.createDepartment({
        name: deptName,
        code: cleanCode,
        language_name: cleanName,
        department_type: 'SECOND_LANGUAGE',
        academic_level: assignForm.academic_level || academicLevel,
        is_language_department: true,
      });
      const createdId = res?.department?.id;
      setAssignNewLangOpen(false);
      setAssignNewLang({ name: '', code: '' });
      await loadAll();
      if (createdId) {
        setAssignForm((prev) => ({
          ...prev,
          category: 'OTHER_LANGUAGE',
          department_id: String(createdId),
        }));
      }
    } catch (err) {
      setAssignError(err?.response?.data?.detail || 'Failed to create language department.');
    } finally {
      setAssignLoading(false);
    }
  };

  const handleSubmitAssignModal = async (e) => {
    e.preventDefault();
    setAssignError('');
    if (!assignForm.department_id || !assignForm.user_id) {
      setAssignError('Please select both a department and a faculty / HOD candidate.');
      return;
    }

    try {
      setAssignLoading(true);
      const res = await principalService.assignAndApproveHOD(
        assignForm.user_id,
        assignForm.department_id,
        { academic_level: assignForm.academic_level }
      );
      setShowAssignModal(false);
      setFeedback({
        type: 'success',
        message: res?.message || 'HOD assigned and approved successfully.',
      });
      await loadAll();
    } catch (err) {
      setAssignError(err?.response?.data?.detail || 'Failed to assign and approve HOD.');
    } finally {
      setAssignLoading(false);
    }
  };

  const handleDeleteHOD = async (card) => {
    const hodObj = card?.hod;
    if (!hodObj?.id) return;
    const hodLabel = hodObj.full_name || hodObj.username || 'this HOD';
    if (
      !window.confirm(
        `Delete HOD '${hodLabel}' from ${card.department_name}? They will be cleanly unassigned without affecting department courses or students.`
      )
    ) {
      return;
    }
    try {
      setActionId(`delete-hod-${card.department_id}`);
      const res = await principalService.deleteHOD(hodObj.id, card.department_id);
      setFeedback({
        type: 'success',
        message: res?.message || `HOD '${hodLabel}' removed cleanly.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to delete HOD.',
      });
    } finally {
      setActionId(null);
    }
  };

  const getKindBadge = (card) => {
    if (card.is_archived) {
      return {
        label: 'Archived / OFF',
        cls: 'bg-slate-100 text-slate-500 border-slate-200',
      };
    }
    if (card.kind === 'ENGLISH') {
      return {
        label: 'English · Comm. Eng & Literature',
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    }
    if (card.kind === 'OTHER_LANGUAGE') {
      return {
        label: 'Other Language · Individual HOD',
        cls: 'bg-teal-50 text-[#085447] border-teal-200',
      };
    }
    return {
      label: card.academic_level === 'PG' ? 'Academic PG Department' : 'Academic Department',
      cls: 'bg-slate-100 text-slate-700 border-slate-200',
    };
  };

  const assignModalDeptPool = useMemo(() => {
    const basePool =
      assignForm.category === 'OTHER_LANGUAGE'
        ? otherLanguageDepts
        : standardAndEngDepts.length > 0
        ? standardAndEngDepts
        : departmentCards;
    return basePool.filter(
      (d) => (d.academic_level || 'UG') === (assignForm.academic_level || academicLevel)
    );
  }, [
    assignForm.category,
    assignForm.academic_level,
    academicLevel,
    otherLanguageDepts,
    standardAndEngDepts,
    departmentCards,
  ]);

  const formatCandidateOptionLabel = (cand) => {
    const name = cand.full_name || cand.username || 'Candidate';
    const lvl = normalizeLevel(cand.academic_level || cand.level || cand.track);
    const lvlTag = lvl ? ` [${lvl}]` : '';
    if (cand.role === 'HOD') {
      const deptLabel = cand.department_name
        ? `${cand.department_name}${cand.department_code ? ` (${cand.department_code})` : ''}`
        : 'Unassigned';
      return `${name}${lvlTag} — Approved HOD (${deptLabel})`;
    }
    const deptLabel = cand.department_name
      ? `${cand.department_name}${cand.department_code ? ` (${cand.department_code})` : ''}`
      : 'Department Unassigned';
    return `${name}${lvlTag} — ${deptLabel} · Faculty`;
  };

  useEffect(() => {
    if (!activeDepartment) return;
    const updatedCard = departmentCards.find(
      (c) => String(c.department_id) === String(activeDepartment.department_id)
    );
    if (updatedCard && updatedCard !== activeDepartment) {
      setActiveDepartment(updatedCard);
    }
  }, [departmentCards, activeDepartment]);

  const handleOpenDepartmentHub = (card) => {
    setActiveDepartment(card);
    setActiveDeptSection(null);
  };

  const assignHodModalNode = showAssignModal && (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-xl border border-slate-200 animate-scaleUp">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#085447]" />
            <h3 className="text-base font-black text-slate-900">
              Assign HOD ({assignForm.academic_level})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowAssignModal(false)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {assignError && (
          <p className="text-xs text-rose-700 font-semibold bg-rose-50 p-2.5 rounded-xl border border-rose-200">
            {assignError}
          </p>
        )}

        <form onSubmit={handleSubmitAssignModal} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-bold mb-1">Academic Level</label>
              <select
                value={assignForm.academic_level}
                onChange={(e) => {
                  const nextLevel = e.target.value;
                  setAssignForm((prev) => ({
                    ...prev,
                    academic_level: nextLevel,
                    department_id: '',
                    user_id: '',
                  }));
                }}
                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
              >
                <option value="UG">UG (FYUGP · 4-Year)</option>
                <option value="PG">PG (2-Year Master)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Department Type</label>
              <select
                value={assignForm.category}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  const nextPool =
                    nextCat === 'OTHER_LANGUAGE'
                      ? otherLanguageDepts
                      : standardAndEngDepts.length > 0
                      ? standardAndEngDepts
                      : departmentCards;
                  setAssignForm((prev) => ({
                    ...prev,
                    category: nextCat,
                    department_id: nextPool[0]?.department_id
                      ? String(nextPool[0].department_id)
                      : '',
                  }));
                }}
                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
              >
                <option value="STANDARD">Standard / English Department</option>
                <option value="OTHER_LANGUAGE">Other Language Department</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-slate-700 font-bold">
                Target {assignForm.academic_level} Department *
              </label>
              {assignForm.category === 'OTHER_LANGUAGE' && (
                <button
                  type="button"
                  onClick={() => setAssignNewLangOpen((prev) => !prev)}
                  className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Language</span>
                </button>
              )}
            </div>

            <select
              value={assignForm.department_id}
              onChange={(e) =>
                setAssignForm((prev) => ({ ...prev, department_id: e.target.value }))
              }
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
            >
              <option value="">— Select {assignForm.academic_level} Department —</option>
              {assignModalDeptPool.map((d) => (
                <option key={d.department_id} value={String(d.department_id)}>
                  {d.department_name} ({d.department_code})
                </option>
              ))}
            </select>

            {assignForm.category === 'OTHER_LANGUAGE' && assignNewLangOpen && (
              <div className="mt-2 p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                <p className="text-[11px] font-bold text-[#085447]">New Language Department</p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Language (e.g. Urdu)"
                    value={assignNewLang.name}
                    onChange={(e) => {
                      const v = e.target.value;
                      const autoCode = v.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
                      setAssignNewLang((prev) => ({
                        name: v,
                        code: prev.code && prev.name ? prev.code : autoCode,
                      }));
                    }}
                    className="flex-1 p-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:border-[#085447]"
                  />
                  <input
                    type="text"
                    placeholder="Code"
                    value={assignNewLang.code}
                    onChange={(e) =>
                      setAssignNewLang((prev) => ({
                        ...prev,
                        code: e.target.value.toUpperCase(),
                      }))
                    }
                    className="w-20 p-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold uppercase outline-none focus:border-[#085447]"
                  />
                  <button
                    type="button"
                    disabled={assignLoading}
                    onClick={handleCreateLanguageInAssignModal}
                    className="px-3 py-2 rounded-lg bg-[#085447] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">
              Select Approved {assignForm.academic_level} HOD or Faculty Candidate *
            </label>
            <select
              value={assignForm.user_id}
              onChange={(e) =>
                setAssignForm((prev) => ({ ...prev, user_id: e.target.value }))
              }
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
            >
              <option value="">— Select Approved HOD / Faculty —</option>
              {scopedCandidates.map((cand) => (
                <option key={cand.id} value={cand.id}>
                  {formatCandidateOptionLabel(cand)}
                </option>
              ))}
            </select>
            <p className="text-[10.5px] text-slate-400 mt-1">
              Only {assignForm.academic_level}-scoped candidates are shown; cross-level faculty are hidden.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowAssignModal(false)}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={assignLoading}
              className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {assignLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Assign HOD</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (activeDepartment) {
    return (
      <>
        <PrincipalHodScopeProvider department={activeDepartment}>
          {activeDeptSection === 'FACULTY' ? (
            <DeptFacultySection
              department={activeDepartment}
              onBackToHub={() => setActiveDeptSection(null)}
            />
          ) : activeDeptSection === 'STUDENTS' ? (
            <DeptStudentsSection
              department={activeDepartment}
              onBackToHub={() => setActiveDeptSection(null)}
            />
          ) : activeDeptSection ? (
            <DeptHubSectionView
              key={`${activeDepartment.department_id}-${activeDeptSection}`}
              sectionKey={activeDeptSection}
              department={activeDepartment}
              onBackToHub={() => setActiveDeptSection(null)}
              onNavigateSection={(sectionKey) => setActiveDeptSection(sectionKey)}
            />
          ) : (
            <DepartmentHubCards
              department={activeDepartment}
              activeSection={activeDeptSection}
              onAssignHod={(dept) => handleOpenAssignModal(dept)}
              onDeleteHod={(dept) => handleDeleteHOD(dept)}
              onSelectSection={(sectionKey) => setActiveDeptSection(sectionKey)}
              onBackToDepartments={() => {
                setActiveDepartment(null);
                setActiveDeptSection(null);
              }}
            />
          )}
        </PrincipalHodScopeProvider>
        {assignHodModalNode}
      </>
    );
  }

  return (
    <div className="space-y-6 pb-12 animate-fadeIn">
      {/* Header & Primary Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#0d7363]">
              Institutional Administration
            </p>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-100 text-slate-600">
              PRINCIPAL VIEW-ONLY
            </span>
          </div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight mt-0.5">
            Departments
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {academicLevel === 'PG'
              ? 'PG Programmes · 2-Year Duration · 6 Periods/Day · PG-150 Marks Scheme'
              : 'UG Departments · FYUGP · Click a department card to open its Faculty, Students, and Timetable cards.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* UG / PG Level Switcher */}
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            {[
              { id: 'UG', label: 'UG (FYUGP)' },
              { id: 'PG', label: 'PG (Postgraduate)' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAcademicLevel(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  academicLevel === tab.id
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleOpenAssignModal(null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition shadow-2xs cursor-pointer"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Assign HOD</span>
          </button>

          <button
            type="button"
            onClick={handleOpenAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0d7363] hover:bg-[#095c4f] text-white text-xs font-bold transition shadow-2xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add {academicLevel} Department</span>
          </button>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#085447] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Status Banner */}
      {feedback.message && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-bold flex items-center justify-between gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-900 border-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#085447] shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback({ type: '', message: '' })}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Departments Cards Grid */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              {academicLevel === 'PG' ? (
                <GraduationCap className="w-4 h-4" />
              ) : (
                <Building2 className="w-4 h-4" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                All {academicLevel} Departments ({departmentCards.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Select any {academicLevel} department card to enter its view
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {[
                { key: 'ALL', label: 'All Departments' },
                { key: 'STANDARD', label: 'Departments' },
                { key: 'ENGLISH', label: 'English' },
                { key: 'OTHER_LANGUAGE', label: 'Other Languages' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTypeFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                    typeFilter === tab.key
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[210px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${academicLevel} department or HOD...`}
                className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
            <span>Loading {academicLevel} department cards...</span>
          </div>
        ) : departmentCards.length === 0 ? (
          <div className="py-12 text-center space-y-2 border border-dashed border-slate-200 rounded-2xl bg-slate-50/40">
            <p className="text-xs font-bold text-slate-700">
              No {academicLevel} departments match your filter
            </p>
            <p className="text-[11px] text-slate-400">
              Click &ldquo;Add {academicLevel} Department&rdquo; above to create one.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {departmentCards.map((card) => {
              const badge = getKindBadge(card);

              return (
                <div
                  key={card.department_id}
                  onClick={() => handleOpenDepartmentHub(card)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenDepartmentHub(card);
                    }
                  }}
                  className={`rounded-2xl border border-slate-200/80 bg-gradient-to-b from-white to-slate-50/60 p-4 flex flex-col justify-between gap-4 hover:border-teal-300 transition shadow-2xs cursor-pointer ${
                    card.is_archived ? 'opacity-80' : ''
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[11px] font-black px-2.5 py-0.5 rounded-lg bg-[#085447]/10 text-[#085447]">
                          {card.department_code || 'DEPT'}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          title={`Edit ${card.department_name}`}
                          onClick={() => handleOpenEditModal(card)}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 text-slate-500 hover:text-[#085447] transition cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title={`Delete ${card.department_name}`}
                          onClick={() => handleOpenDeleteModal(card)}
                          className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-500 hover:text-rose-700 transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-sm font-black text-slate-900 leading-snug">
                        {card.department_name}
                      </h4>
                      {card.description && (
                        <p className="text-[11px] text-slate-500 line-clamp-2 mt-1">
                          {card.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600 pt-1 flex-wrap">
                      {card.batches_count !== null && card.batches_count !== undefined && (
                        <span>{card.batches_count} Batches ·</span>
                      )}
                      {card.total_students !== null && card.total_students !== undefined && (
                        <span>{card.total_students} Students ·</span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-[#0d7363]" />
                        {card.total_teachers ?? 0} Faculty
                      </span>
                    </div>
                  </div>

                  {/* HOD Assignment Section on Card */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-3 border-t border-slate-200/70 cursor-default"
                  >
                    {card.hod ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-[#085447] text-white font-bold flex items-center justify-center text-xs shrink-0">
                            {(card.hod.full_name || card.hod.username || 'HD')
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#0d7363]">
                              Assigned HOD
                            </p>
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {card.hod.full_name || card.hod.username}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenAssignModal(card)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                          >
                            Reassign
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteHOD(card)}
                            disabled={actionId === `delete-hod-${card.department_id}`}
                            title="Delete HOD"
                            className="px-2 py-1 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1"
                          >
                            {actionId === `delete-hod-${card.department_id}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>Delete HOD</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-amber-700">
                          HOD Not Assigned
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenAssignModal(card)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Assign HOD</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Department / Other Language Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-xl border border-slate-200 animate-scaleUp">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#085447]" />
                <h3 className="text-base font-black text-slate-900">
                  Add {deptForm.academic_level} Department or Language
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <p className="text-xs text-rose-700 font-semibold bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {modalError}
              </p>
            )}

            <form onSubmit={handleCreateDepartment} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Academic Level</label>
                  <select
                    value={deptForm.academic_level}
                    onChange={(e) =>
                      setDeptForm((prev) => ({ ...prev, academic_level: e.target.value }))
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                  >
                    <option value="UG">UG (FYUGP)</option>
                    <option value="PG">PG (Postgraduate)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Category</label>
                  <select
                    value={deptForm.department_type}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setCustomLangMode(false);
                      setDeptForm((prev) => ({
                        ...prev,
                        department_type: nextType,
                        name: nextType === 'SECOND_LANGUAGE' ? '' : prev.name,
                        code: nextType === 'SECOND_LANGUAGE' ? '' : prev.code,
                      }));
                    }}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                  >
                    <option value="STANDARD">Standard Department</option>
                    <option value="ENGLISH">Department of English</option>
                    <option value="SECOND_LANGUAGE">Other Language</option>
                  </select>
                </div>
              </div>

              {deptForm.department_type === 'SECOND_LANGUAGE' && (
                <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#085447] inline-flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" />
                      Choose Language or Add New Language
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomLangMode(true);
                        setDeptForm((prev) => ({ ...prev, name: '', code: '' }));
                      }}
                      className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-white border border-teal-300 text-[#085447] hover:bg-teal-100 cursor-pointer"
                    >
                      + Add Language
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {languagePresets.map((pr) => (
                      <button
                        key={pr.default_code}
                        type="button"
                        disabled={pr.exists}
                        onClick={() => handleSelectLanguagePresetInAddModal(pr)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                          pr.exists
                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                            : deptForm.code === pr.default_code
                            ? 'bg-[#085447] text-white border-[#085447] cursor-pointer'
                            : 'bg-white text-slate-700 border-teal-200 hover:bg-teal-100 cursor-pointer'
                        }`}
                      >
                        {pr.language} ({pr.default_code}){pr.exists ? ' · Added' : ''}
                      </button>
                    ))}
                  </div>

                  {customLangMode && (
                    <p className="text-[10.5px] text-[#085447] font-medium">
                      Enter a custom language department name and code below.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Name *</label>
                <input
                  type="text"
                  placeholder={
                    deptForm.academic_level === 'PG'
                      ? 'e.g. Master of Computer Applications (MCA)'
                      : 'e.g. Department of Computer Applications'
                  }
                  value={deptForm.name}
                  onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Code *</label>
                <input
                  type="text"
                  placeholder={deptForm.academic_level === 'PG' ? 'e.g. MCA201' : 'e.g. BCA'}
                  value={deptForm.code}
                  onChange={(e) =>
                    setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })
                  }
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-mono font-bold uppercase"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Optional notes for this department"
                  value={deptForm.description}
                  onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalLoading}
                  className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {modalLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Department</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {assignHodModalNode}

      {/* Edit Department Modal */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-xl border border-slate-200 animate-scaleUp">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-[#085447]" />
                <h3 className="text-base font-black text-slate-900">Edit Department</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <p className="text-xs text-rose-700 font-semibold bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {editError}
              </p>
            )}

            <form onSubmit={handleSubmitEditDepartment} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Academic Level</label>
                  <select
                    value={editForm.academic_level}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, academic_level: e.target.value }))
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                  >
                    <option value="UG">UG (FYUGP)</option>
                    <option value="PG">PG (Postgraduate)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Category</label>
                  <select
                    value={editForm.department_type}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, department_type: e.target.value }))
                    }
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                  >
                    <option value="STANDARD">Standard Department</option>
                    <option value="ENGLISH">Department of English</option>
                    <option value="SECOND_LANGUAGE">Second / Other Language</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Name *</label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Code *</label>
                <input
                  type="text"
                  required
                  value={editForm.code}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))
                  }
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-mono font-bold uppercase text-slate-800"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  HOD Assignment (Optional)
                </label>
                <select
                  value={editForm.hod_user_id}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, hod_user_id: e.target.value }))
                  }
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800"
                >
                  <option value="">— No HOD Assigned —</option>
                  {editForm.hod_user_id &&
                    !assignableCandidates.some(
                      (c) => String(c.id) === String(editForm.hod_user_id)
                    ) && (
                      <option value={editForm.hod_user_id}>
                        {editForm.current_hod_label || 'Current HOD'}
                      </option>
                    )}
                  {assignableCandidates
                    .filter((cand) => {
                      const lvl = normalizeLevel(cand.academic_level || cand.level || cand.track);
                      return !lvl || lvl === editForm.academic_level;
                    })
                    .map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {formatCandidateOptionLabel(cand)}
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editLoading}
                  className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {editLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Department Confirmation Modal */}
      {deleteConfirmDept && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl border border-slate-200 animate-scaleUp text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-700">
                <Trash2 className="w-4 h-4" />
                <h3 className="text-base font-black text-slate-900">Delete Department</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmDept(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-slate-600 leading-relaxed">
              Are you sure you want to delete{' '}
              <strong className="text-slate-900">
                {deleteConfirmDept.department_name} ({deleteConfirmDept.department_code})
              </strong>
              ? This action cannot be undone. Departments with linked courses, faculty, or student records cannot be removed.
            </p>

            {deleteError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteConfirmDept(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteLoading}
                onClick={handleConfirmDeleteDepartment}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deleteLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}