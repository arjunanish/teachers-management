import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Calendar,
  Building,
  Mail,
  Phone,
  BookOpen,
  Pencil,
  Loader2,
  X,
  Save,
  AlertCircle,
  BarChart3,
  UserPlus,
  Lock,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import AddFacultyModal from '../../../components/hod/AddFacultyModal';

export default function TeachersProfiles({
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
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
  const { isEnglishDept, isSecondLanguageDept, classTeacherDisabled, isPrincipalScope } = useHodStream();
  const isEmbeddedView = Boolean(isPrincipalView || isPrincipalScope);
  const hideClassTeacherTab = Boolean(
    classTeacherDisabled ||
      isSecondLanguageDept ||
      user?.class_teacher_disabled ||
      user?.is_second_language_department
  );

  // Mode: 'DIRECTORY' | 'DETAIL'
  const [viewMode, setViewMode] = useState('DIRECTORY');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [loadError, setLoadError] = useState('');

  // Directory Data
  const [facultyList, setFacultyList] = useState([]);
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [directoryStats, setDirectoryStats] = useState({
    total_faculty: 0,
    active_profiles: 0,
    pending_review: 0,
    completion_percentage: 0,
  });

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Selected Faculty for Detailed View
  const [selectedFaculty, setSelectedFaculty] = useState(null);

  // Edit & Delete Faculty Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [facultyToDelete, setFacultyToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone_number: '',
    qualification: '',
    specialization: '',
  });

  const extractApiError = (err, fallback) => {
    const data = err?.response?.data;
    if (!data) return fallback;
    if (typeof data === 'string') return data;
    const prioritized = data.detail || data.phone_number || data.email || data.first_name || data.last_name;
    if (prioritized) {
      return Array.isArray(prioritized) ? prioritized[0] : String(prioritized);
    }
    const firstVal = Object.values(data).find((v) => v !== null && v !== undefined && String(v).trim() !== '');
    if (firstVal) {
      return Array.isArray(firstVal) ? firstVal[0] : String(firstVal);
    }
    return fallback;
  };

  const canModifyFaculty = (facultyObj) => {
    if (!facultyObj || isReadOnlyMode) return false;
    return facultyObj.role !== 'HOD' && String(facultyObj.user_id) !== String(user?.id);
  };

  const getInitials = (name) => {
    if (!name) return 'TR';
    const clean = name.replace(/^(Dr\.|Mr\.|Ms\.|Prof\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // Load Directory Data from PostgreSQL API with per-request isolation and compact payload
  const loadFacultyData = async () => {
    try {
      setLoading(true);
      setLoadError('');
      const ctxParams = filterContext && typeof filterContext === 'object' ? { ...filterContext } : {};
      if (ctxParams.department_id) {
        ctxParams.department = ctxParams.department_id;
      }
      const [listOutcome, statsOutcome, yearsOutcome] = await Promise.allSettled([
        hodService.getFacultyProfiles({ ...ctxParams, compact: true }),
        hodService.getFacultyDirectoryStats(ctxParams),
        hodService.getAcademicYears(),
      ]);

      if (listOutcome.status === 'fulfilled') {
        const list = Array.isArray(listOutcome.value) ? listOutcome.value : [];
        setFacultyList(list);

        if (statsOutcome.status === 'fulfilled' && statsOutcome.value) {
          setDirectoryStats(statsOutcome.value);
        } else {
          // Derive live directory stats from the returned PostgreSQL faculty list if stats endpoint timed out
          const total = list.length;
          const active = list.filter((f) => Boolean(f.is_active)).length;
          const pending = list.filter(
            (f) => !String(f.qualification || '').trim() || !String(f.specialization || '').trim()
          ).length;
          setDirectoryStats({
            total_faculty: total,
            active_profiles: active,
            pending_review: pending,
            completion_percentage: total > 0 ? Math.round((active / total) * 1000) / 10 : 100,
          });
        }
      } else {
        const err = listOutcome.reason;
        console.error('Failed to load faculty directory:', err);
        setLoadError(
          err?.userMessage ||
            err?.response?.data?.detail ||
            'Unable to load teachers list. Please retry.'
        );
      }

      if (yearsOutcome.status === 'fulfilled' && Array.isArray(yearsOutcome.value) && yearsOutcome.value.length > 0) {
        const yearsRes = yearsOutcome.value;
        const currentYr =
          yearsRes.find((y) => y.is_current && !y.is_archived) ||
          yearsRes.find((y) => !y.is_archived) ||
          yearsRes[0];
        setActiveAcademicYear(currentYr?.name || '');
      }
    } catch (err) {
      console.error('Unexpected error loading faculty directory:', err);
      setLoadError(err?.userMessage || err?.response?.data?.detail || 'Unable to load teachers list. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFacultyData();
  }, [
    filterContext?.department_id,
    filterContext?.academic_year_id,
    filterContext?.year_number,
    filterContext?.semester,
  ]);

  // Filtered List for Directory Table
  const filteredFaculty = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyList.filter((f) => {
      const matchSearch =
        !q ||
        f.full_name?.toLowerCase().includes(q) ||
        f.employee_id?.toLowerCase().includes(q) ||
        f.email?.toLowerCase().includes(q) ||
        f.department_name?.toLowerCase().includes(q) ||
        f.department_code?.toLowerCase().includes(q);

      const matchStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'ACTIVE' && f.is_active) ||
        (statusFilter === 'INACTIVE' && !f.is_active);

      return matchSearch && matchStatus;
    });
  }, [facultyList, searchQuery, statusFilter]);

  // Deduplicate assigned subjects and classes on detail view defensively
  const uniqueAssignedSubjects = useMemo(() => {
    const list = selectedFaculty?.assigned_subjects || [];
    const seen = new Set();
    return list.filter((s) => {
      const key = `${s.assignment_id || ''}-${s.code || ''}-${s.class_name || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [selectedFaculty]);

  const uniqueAssignedClasses = useMemo(() => {
    const list = selectedFaculty?.assigned_classes || [];
    const seen = new Set();
    return list.filter((c) => {
      const key = c.class_id || c.class_name;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [selectedFaculty]);

  // Open detailed profile view
  const handleOpenDetail = async (facultyId) => {
    try {
      setLoading(true);
      const detail = await hodService.getFacultyDetail(facultyId);
      setSelectedFaculty(detail);
      setViewMode('DETAIL');
    } catch (err) {
      setFeedback({ type: 'error', text: err.response?.data?.detail || 'Could not open teacher details. Please try again.' });
    } finally {
      setLoading(false);
    }
  };

  // Open Edit Profile Modal
  const handleOpenEdit = (targetFaculty = null) => {
    const target = targetFaculty?.id ? targetFaculty : selectedFaculty;
    if (!target) return;
    if (targetFaculty?.id) {
      setSelectedFaculty(target);
    }
    setEditForm({
      first_name: target.first_name || target.user?.first_name || '',
      last_name: target.last_name || target.user?.last_name || '',
      email: target.email || target.user?.email || '',
      phone_number: target.phone_number || '',
      qualification: target.qualification || '',
      specialization: target.specialization || '',
    });
    setShowEditModal(true);
  };

  // Save Profile Edit
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!selectedFaculty) return;

    try {
      setSaving(true);
      const updated = await hodService.updateFacultyProfile(selectedFaculty.id, {
        qualification: String(editForm.qualification || '').trim(),
        specialization: String(editForm.specialization || '').trim(),
        user: {
          first_name: String(editForm.first_name || '').trim(),
          last_name: String(editForm.last_name || '').trim(),
          phone_number: String(editForm.phone_number || '').trim(),
        },
      });

      setSelectedFaculty(updated);
      setShowEditModal(false);
      setFeedback({ type: 'success', text: 'Teacher profile updated successfully.' });
      await loadFacultyData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: extractApiError(err, 'Failed to save changes. Please verify input data.'),
      });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  // Delete or deactivate faculty profile with confirmation
  const handleConfirmDelete = async () => {
    if (!facultyToDelete?.id) return;

    try {
      setDeleting(true);
      const deletedId = facultyToDelete.id;
      const res = await hodService.deleteFacultyProfile(deletedId);
      setFacultyToDelete(null);
      if (selectedFaculty?.id === deletedId) {
        setSelectedFaculty(null);
        setViewMode('DIRECTORY');
      }
      setFeedback({
        type: 'success',
        text: res?.detail || 'Faculty member removed successfully.',
      });
      await loadFacultyData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: extractApiError(err, 'Failed to remove faculty member.'),
      });
    } finally {
      setDeleting(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  const deptHeaderLabel =
    selectedFaculty?.department_name || facultyList[0]?.department_name || 'Department Faculty Records';

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-5 pb-16 animate-fadeIn font-sans text-slate-800">
      {/* 1. Global Navigation Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-700 uppercase tracking-wider">
            <Building className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{deptHeaderLabel}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-0.5 truncate">
            {viewMode === 'DIRECTORY' ? 'Department Faculty Members' : selectedFaculty?.full_name}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          {viewMode === 'DIRECTORY' && !isReadOnlyMode && (
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer transition"
            >
              <UserPlus className="w-3.5 h-3.5" /> Add Faculty
            </button>
          )}
          {activeAcademicYear && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-teal-700" />
              <span>Batch: {activeAcademicYear}</span>
            </div>
          )}
        </div>
      </div>

      {/* Faculty Sub-Navigation Tabs */}
      {!isEmbeddedView && (
      <div className="flex items-center gap-5 sm:gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
        <button
          type="button"
          onClick={() => navigate('/hod/faculty')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/profiles')}
          className="pb-3 border-b-2 border-[#107b70] text-[#107b70] font-black cursor-pointer whitespace-nowrap"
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
        {!hideClassTeacherTab && (
          <button
            type="button"
            onClick={() => navigate('/hod/faculty/class-teacher')}
            className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
          >
            Class Teacher Assignment
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/leave')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Leave Management
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/substitutions')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Substitutions
        </button>
      </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loadError && (
        <div className="p-3.5 rounded-2xl text-xs font-bold bg-rose-50 text-rose-800 border border-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadFacultyData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: TEACHERS DIRECTORY                                               */}
      {/* ========================================================================= */}
      {viewMode === 'DIRECTORY' && (
        <div className="space-y-5 animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500 max-w-2xl">
              View profile details, qualifications, specialization, contact details, and allocated subjects for all appointed department teachers.
            </p>
            {isEnglishDept && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[11px] font-bold">
                <Building className="w-3.5 h-3.5" />
                Anchored in BA Communicative English · Shared with BA Literature
              </span>
            )}
          </div>

          {/* 3 Metric Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Total Department Teachers</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.total_faculty}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Appointed in department
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Active Profiles</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.active_profiles}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1">
                {directoryStats.completion_percentage}% active status
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Qualification Updates Needed</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.pending_review}</h4>
              <p className="text-[11px] font-bold text-amber-600 mt-1">
                {directoryStats.pending_review > 0
                  ? 'Missing qualification or specialization'
                  : 'All academic profiles complete'}
              </p>
            </div>
          </div>

          {/* Directory Card & Table */}
          <div className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Registered Faculty Members</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select a faculty member to view contact information, qualifications, and allocated subjects.
                </p>
              </div>
              <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-bold w-fit shrink-0">
                Showing {filteredFaculty.length} of {facultyList.length}
              </span>
            </div>

            {/* Search & Filter Controls */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search by teacher name, employee ID, or email..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {facultyList[0]?.department_code && (
                  <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 whitespace-nowrap">
                    Dept: <strong className="text-slate-800 font-bold">{facultyList[0].department_code}</strong>
                  </div>
                )}

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer flex-1 sm:flex-initial"
                >
                  <option value="ALL">Status: All Teachers</option>
                  <option value="ACTIVE">Active Only</option>
                  <option value="INACTIVE">Inactive Only</option>
                </select>
              </div>
            </div>

            {/* Responsive Table */}
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[680px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2.5 px-3">Teacher Name &amp; Contact</th>
                    <th className="py-2.5 px-3">Employee ID</th>
                    <th className="py-2.5 px-3">Department</th>
                    <th className="py-2.5 px-3">Qualification</th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                    {!isReadOnlyMode && <th className="py-2.5 px-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={isReadOnlyMode ? 6 : 7} className="py-14 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                        <span>Fetching teacher profiles...</span>
                      </td>
                    </tr>
                  ) : loadError && facultyList.length === 0 ? (
                    <tr>
                      <td colSpan={isReadOnlyMode ? 6 : 7} className="py-14 text-center text-slate-500 space-y-2">
                        <p className="font-bold text-rose-700">{loadError}</p>
                        <button
                          type="button"
                          onClick={loadFacultyData}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Retry Loading Faculty
                        </button>
                      </td>
                    </tr>
                  ) : filteredFaculty.length === 0 ? (
                    <tr>
                      <td colSpan={isReadOnlyMode ? 6 : 7} className="py-14 text-center text-slate-400 space-y-1">
                        <p className="font-bold text-slate-600">No teachers found</p>
                        <p className="text-[11px]">
                          {searchQuery
                            ? `No faculty records matched "${searchQuery}".`
                            : 'No faculty records available in this department.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredFaculty.map((f, idx) => (
                      <tr
                        key={`faculty-row-${f.id || idx}`}
                        onClick={() => handleOpenDetail(f.id)}
                        className="hover:bg-teal-50/30 transition cursor-pointer group"
                      >
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-xs flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                              {getInitials(f.full_name)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 text-xs truncate group-hover:text-teal-800 transition-colors">
                                {f.full_name}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {f.email || 'No email recorded'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-medium text-slate-700 whitespace-nowrap">
                          {f.employee_id || '—'}
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-700 whitespace-nowrap">
                          {f.department_code || f.department_name || '—'}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-600 max-w-[160px] truncate">
                          {f.qualification || '—'}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-600 whitespace-nowrap">
                          {f.designation || (f.role === 'HOD' ? 'HOD' : 'Faculty')}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                              f.is_active
                                ? 'bg-[#e4f7f4] text-[#107b70]'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {f.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {!isReadOnlyMode && (
                          <td
                            className="py-3 px-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canModifyFaculty(f) ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(f)}
                                  title="Edit Faculty Profile"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#085447] hover:bg-teal-50 transition cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFacultyToDelete(f)}
                                  title="Remove Faculty"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] font-semibold text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: TEACHER PROFILE DETAIL                                            */}
      {/* ========================================================================= */}
      {viewMode === 'DETAIL' && selectedFaculty && (
        <div className="space-y-5 animate-fadeIn">
          {/* Back Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-100 shadow-2xs">
            <button
              type="button"
              onClick={() => setViewMode('DIRECTORY')}
              className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-teal-800 cursor-pointer transition w-fit"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Teachers List
            </button>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => navigate('/hod/faculty/workload')}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5" /> Workload &amp; Timetable
              </button>
              {selectedFaculty.role === 'HOD' || String(selectedFaculty.user_id) === String(user?.id) || isReadOnlyMode ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold">
                  <Lock className="w-3 h-3" /> {isReadOnlyMode ? 'View Only' : 'Read-Only in HOD Mode'}
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit()}
                    className="flex items-center justify-center gap-1.5 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit Profile Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setFacultyToDelete(selectedFaculty)}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove Faculty
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 8 Columns: Identity, Metadata, Contacts, Allocated Subjects/Classes & Documents */}
            <div className="lg:col-span-8 bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
              {/* Profile Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-slate-100">
                <div className="w-16 h-16 rounded-2xl bg-[#dcf4f1] text-[#107b70] font-black text-2xl flex items-center justify-center shrink-0">
                  {getInitials(selectedFaculty.full_name)}
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xl font-bold text-slate-900 truncate">{selectedFaculty.full_name}</h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        selectedFaculty.is_active
                          ? 'bg-[#e4f7f4] text-[#107b70]'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {selectedFaculty.is_active ? 'Active' : 'Inactive'}
                    </span>
                    <span className="px-2.5 py-0.5 bg-slate-100 text-slate-600 rounded-full text-[10px] font-bold">
                      {selectedFaculty.role === 'HOD' ? 'Head of Department' : 'Department Faculty'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {selectedFaculty.designation || (selectedFaculty.role === 'HOD' ? 'HOD' : 'Faculty')}
                    {selectedFaculty.department_name ? ` · ${selectedFaculty.department_name}` : ''}
                  </p>
                </div>
              </div>

              {/* 4 Quick Metadata Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50/70 rounded-2xl p-3.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Employee ID</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 font-mono truncate">
                    {selectedFaculty.employee_id || '—'}
                  </p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-3.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Department</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                    {selectedFaculty.department_code || selectedFaculty.department_name || '—'}
                  </p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-3.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Designation</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                    {selectedFaculty.designation || (selectedFaculty.role === 'HOD' ? 'HOD' : 'Faculty')}
                  </p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-3.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Date of Joining</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">
                    {selectedFaculty.joining_date || '—'}
                  </p>
                </div>
              </div>

              {/* Contact Information */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Direct Contacts</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="flex items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
                      <Mail className="w-3.5 h-3.5" /> Email
                    </span>
                    <span className="font-semibold text-slate-800 truncate">{selectedFaculty.email || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400 flex items-center gap-1.5 shrink-0">
                      <Phone className="w-3.5 h-3.5" /> Phone
                    </span>
                    <span className="font-semibold text-slate-800">{selectedFaculty.phone_number || '—'}</span>
                  </div>
                </div>
              </div>

              {/* Allocated Subjects & Classes */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-teal-700" /> Allocated Subjects &amp; Classes
                  </h4>
                  <span className="text-[11px] font-bold text-slate-500">
                    {uniqueAssignedSubjects.length} subjects · {uniqueAssignedClasses.length} classes
                  </span>
                </div>

                {uniqueAssignedSubjects.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 italic">No subjects allocated to this faculty member yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[460px]">
                      <thead>
                        <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                          <th className="py-2 pr-3">Code</th>
                          <th className="py-2 pr-3">Subject Name</th>
                          <th className="py-2 pr-3">Class / Cohort</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 text-right">Credits</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {uniqueAssignedSubjects.map((sub, idx) => (
                          <tr key={`detail-sub-${sub.assignment_id || idx}`} className="hover:bg-slate-50/60">
                            <td className="py-2.5 pr-3 font-mono font-bold text-teal-800 whitespace-nowrap">
                              {sub.code || '—'}
                            </td>
                            <td className="py-2.5 pr-3 font-semibold text-slate-800">{sub.name || '—'}</td>
                            <td className="py-2.5 pr-3 text-slate-600">{sub.class_name || '—'}</td>
                            <td className="py-2.5 pr-3">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                                {sub.paper_type || 'CORE'}
                              </span>
                            </td>
                            <td className="py-2.5 text-right font-bold text-slate-800">{sub.credits ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Uploaded Documents */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Official Documents &amp; Records</h4>
                <div className="space-y-2">
                  {(selectedFaculty.documents || []).length === 0 ? (
                    <p className="text-xs text-slate-400 py-2 italic">No additional documents uploaded for this profile.</p>
                  ) : (
                    selectedFaculty.documents.map((doc, idx) => (
                      <div
                        key={`doc-${idx}`}
                        className="flex items-center justify-between p-3 bg-slate-50/70 border border-slate-100 rounded-2xl text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <FileText className="w-4 h-4 text-teal-700" />
                          <span className="font-bold text-slate-800">{doc.title}</span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {doc.status} · {doc.date}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Right 4 Columns: Qualifications, Specialization & Assigned Classes */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Academic Background</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Qualifications, specialization, and class responsibilities.
                  </p>
                </div>

                <div className="space-y-3 text-xs divide-y divide-slate-100">
                  <div className="pt-2 flex items-start justify-between gap-3">
                    <span className="text-slate-400 shrink-0">Qualification</span>
                    <span className="font-bold text-slate-900 text-right">{selectedFaculty.qualification || '—'}</span>
                  </div>
                  <div className="pt-2.5 flex items-start justify-between gap-3">
                    <span className="text-slate-400 shrink-0">Specialization</span>
                    <span className="font-bold text-slate-900 text-right">{selectedFaculty.specialization || '—'}</span>
                  </div>
                  <div className="pt-2.5 flex items-start justify-between gap-3">
                    <span className="text-slate-400 shrink-0">Date of Birth</span>
                    <span className="font-bold text-slate-900 text-right">{selectedFaculty.date_of_birth || '—'}</span>
                  </div>
                  <div className="pt-2.5 flex items-start justify-between gap-3">
                    <span className="text-slate-400 shrink-0">Blood Group</span>
                    <span className="font-bold text-slate-900 text-right">{selectedFaculty.blood_group || '—'}</span>
                  </div>
                  {selectedFaculty.certificates && (
                    <div className="pt-2.5 space-y-1">
                      <span className="text-slate-400 block">Certificates</span>
                      <p className="font-medium text-slate-800 whitespace-pre-line">{selectedFaculty.certificates}</p>
                    </div>
                  )}
                </div>

                {/* Class Teacher Responsibilities */}
                {Array.isArray(selectedFaculty.class_teacher_classes) &&
                  selectedFaculty.class_teacher_classes.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Class Teacher For</p>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedFaculty.class_teacher_classes.map((ct, idx) => (
                          <span
                            key={`ct-cls-${ct.id || idx}`}
                            className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-bold"
                          >
                            {ct.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Assigned Classes */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned Classes</p>
                  {uniqueAssignedClasses.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {uniqueAssignedClasses.map((c, idx) => (
                        <span
                          key={`assigned-cls-${c.class_id || idx}`}
                          className="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-semibold"
                        >
                          {c.class_name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 italic">No classes assigned yet</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT PROFILE MODAL                                                        */}
      {/* ========================================================================= */}
      {showEditModal && selectedFaculty && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl animate-scaleIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900">Update Teacher Information</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Edit personal and qualification details for {selectedFaculty.full_name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">First Name</label>
                  <input
                    type="text"
                    value={editForm.first_name}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, first_name: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Last Name</label>
                  <input
                    type="text"
                    value={editForm.last_name}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, last_name: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Email Address (Locked)</label>
                  <input
                    type="email"
                    value={editForm.email}
                    disabled
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl outline-none text-slate-500 cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    placeholder="e.g. +91 9876543210"
                    value={editForm.phone_number}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, phone_number: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Educational Qualification</label>
                <input
                  type="text"
                  placeholder="e.g. PhD Computer Science, MCA"
                  value={editForm.qualification}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, qualification: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Area of Specialization</label>
                <input
                  type="text"
                  placeholder="e.g. Machine Learning, Cloud Computing"
                  value={editForm.specialization}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, specialization: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AddFacultyModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        departmentLabel={deptHeaderLabel}
        onCreated={(res) => {
          setFeedback({ type: 'success', text: res?.message || 'Faculty member added successfully.' });
          loadFacultyData();
          setTimeout(() => setFeedback(null), 4000);
        }}
      />

      {facultyToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-4 animate-fadeIn">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900">Remove Faculty Member</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Are you sure you want to remove{' '}
                  <span className="font-bold text-slate-800">{facultyToDelete.full_name}</span> from your
                  department faculty directory?
                </p>
                <p className="text-[11px] text-slate-400 mt-2">
                  Active class teacher and subject assignments will be cleared. If historical attendance or
                  marks records exist, the profile will be safely deactivated to preserve academic history.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setFacultyToDelete(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Confirm Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
