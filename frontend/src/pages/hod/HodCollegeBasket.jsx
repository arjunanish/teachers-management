import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShoppingBag,
  Plus,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Search,
  RefreshCw,
  X,
  ArrowRight,
  ShieldAlert,
} from 'lucide-react';
import { hodService, manualCreateSubject } from '../../api/hodService';

export default function HodCollegeBasket() {
  const navigate = useNavigate();

  const [baskets, setBaskets] = useState([]);
  const [adminEnabledBatches, setAdminEnabledBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [deletingItemId, setDeletingItemId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Synchronous double-submit lock
  const submitLockRef = useRef(false);

  // Top Filters
  const [selectedBatch, setSelectedBatch] = useState('ALL');
  const [selectedSem, setSelectedSem] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Active Selected Basket
  const [activeBasketId, setActiveBasketId] = useState(null);

  // Modal States
  const [showBasketModal, setShowBasketModal] = useState(false);
  const [editingBasketId, setEditingBasketId] = useState(null);
  const [initialFormSnapshot, setInitialFormSnapshot] = useState('');
  const [deleteConfirmBasket, setDeleteConfirmBasket] = useState(null);

  // Master Form State
  const [basketFormData, setBasketFormData] = useState({
    admission_batch: '',
    semester: '',
    curriculum_scheme: '2024 scheme',
    items: [{ code: '', name: '', credits: 4 }],
  });

  const showToast = (type, text, duration = 4500) => {
    setFeedback({ type, text });
    if (duration > 0) {
      setTimeout(() => setFeedback(null), duration);
    }
  };

  // Load Master Catalog + Admin-Enabled Batches/Semesters
  const loadMasterCatalog = async () => {
    if (!navigator.onLine) {
      showToast('error', 'No internet connection. Please check your network and retry.');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const [catalogueData, governanceBatches] = await Promise.all([
        hodService.getCollegeCatalogue(),
        hodService.getHodEnabledGovernance().catch(() => []),
      ]);

      const basketList = Array.isArray(catalogueData) ? catalogueData : [];
      const govList = Array.isArray(governanceBatches) ? governanceBatches : [];

      setBaskets(basketList);
      setAdminEnabledBatches(govList);

      if (basketList.length > 0 && !activeBasketId) {
        setActiveBasketId(basketList[0].id);
      }
    } catch (err) {
      showToast(
        'error',
        err.response?.data?.detail || 'Failed to load college basket catalogue.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMasterCatalog();
  }, []);

  // Batches allowed by Admin (fallback to existing baskets if admin hasn't toggled yet)
  const availableBatches = useMemo(() => {
    if (adminEnabledBatches.length > 0) {
      return adminEnabledBatches.map((b) => b.name);
    }
    const set = new Set();
    baskets.forEach((b) => {
      if (b.academic_year && b.academic_year !== 'College Level') {
        set.add(b.academic_year);
      }
    });
    return Array.from(set).sort();
  }, [adminEnabledBatches, baskets]);

  // Semesters enabled by Admin for a given batch name (no hardcoded fallback)
  const getAllowedSemestersForBatch = (batchName) => {
    const matched = adminEnabledBatches.find((b) => b.name === batchName);
    if (matched && Array.isArray(matched.enabled_semesters)) {
      return matched.enabled_semesters.map(String);
    }
    return [];
  };

  // Semesters available for the top filter dropdown
  const availableFilterSemesters = useMemo(() => {
    const semSet = new Set();
    if (selectedBatch !== 'ALL') {
      getAllowedSemestersForBatch(selectedBatch).forEach((s) => semSet.add(Number(s)));
    } else {
      adminEnabledBatches.forEach((b) => {
        if (Array.isArray(b.enabled_semesters)) {
          b.enabled_semesters.forEach((s) => semSet.add(Number(s)));
        }
      });
    }
    baskets.forEach((b) => {
      if (b.semester_number) semSet.add(Number(b.semester_number));
    });
    return Array.from(semSet).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  }, [adminEnabledBatches, baskets, selectedBatch]);

  // Filtered Baskets by Top Filter Bar
  const filteredBaskets = useMemo(() => {
    return baskets.filter((b) => {
      const matchBatch = selectedBatch === 'ALL' || b.academic_year === selectedBatch;
      const matchSem = selectedSem === 'ALL' || String(b.semester_number) === String(selectedSem);
      return matchBatch && matchSem;
    });
  }, [baskets, selectedBatch, selectedSem]);

  // Current Active Basket Object
  const currentBasket = useMemo(() => {
    return baskets.find((b) => b.id === activeBasketId) || filteredBaskets[0] || null;
  }, [baskets, activeBasketId, filteredBaskets]);

  // Filter subjects in active table view
  const currentSubjects = useMemo(() => {
    if (!currentBasket || !Array.isArray(currentBasket.subjects)) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return currentBasket.subjects;
    return currentBasket.subjects.filter(
      (s) => s.code?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q)
    );
  }, [currentBasket, searchQuery]);

  // Helper to determine Year of Study automatically from semester number
  const resolveYearOfStudy = (sem) => {
    const s = parseInt(sem, 10) || 1;
    if (s <= 2) return 'First Year';
    if (s <= 4) return 'Second Year';
    if (s <= 6) return 'Third Year';
    return 'Fourth Year';
  };

  // Open Modal to create/populate an Admin-enabled semester basket
  const openCreateModal = () => {
    if (availableBatches.length === 0) {
      showToast(
        'error',
        'No active batch/semester is currently enabled by System Admin for HOD.'
      );
      return;
    }

    setEditingBasketId(null);
    const defaultBatch =
      selectedBatch !== 'ALL' && availableBatches.includes(selectedBatch)
        ? selectedBatch
        : availableBatches[0];

    const allowedSems = getAllowedSemestersForBatch(defaultBatch);
    const defaultSem =
      selectedSem !== 'ALL' && allowedSems.includes(String(selectedSem))
        ? String(selectedSem)
        : allowedSems[0] || '1';

    const formInit = {
      admission_batch: defaultBatch,
      semester: defaultSem,
      curriculum_scheme: currentBasket?.curriculum_scheme || '2024 scheme',
      items: [{ code: '', name: '', credits: 4 }],
    };
    setBasketFormData(formInit);
    setInitialFormSnapshot('');
    setShowBasketModal(true);
  };

  // Handle batch selection change inside modal
  const handleModalBatchSelect = (val) => {
    const allowedSems = getAllowedSemestersForBatch(val);
    setBasketFormData((prev) => ({
      ...prev,
      admission_batch: val,
      semester: allowedSems[0] || '1',
    }));
  };

  // Open Modal to Edit existing semester basket
  const openEditModal = (basket) => {
    setEditingBasketId(basket.id);
    const activeSubs = Array.isArray(basket.subjects) ? basket.subjects : [];
    const existingItems =
      activeSubs.length > 0
        ? activeSubs.map((s) => ({
            id: s.item_id,
            code: s.code || '',
            name: s.name || '',
            credits: s.credits || 4,
          }))
        : [{ code: '', name: '', credits: 4 }];

    const formInit = {
      admission_batch: basket.academic_year || '',
      semester: String(basket.semester_number || '1'),
      curriculum_scheme: basket.curriculum_scheme || '2024 scheme',
      items: existingItems,
    };
    setBasketFormData(formInit);
    setInitialFormSnapshot(JSON.stringify(formInit));
    setShowBasketModal(true);
  };

  // Detect whether form actually has unsaved changes (prevents redundant duplicate saves)
  const hasUnsavedChanges = useMemo(() => {
    if (!editingBasketId) return true;
    return JSON.stringify(basketFormData) !== initialFormSnapshot;
  }, [basketFormData, editingBasketId, initialFormSnapshot]);

  // Dynamic Subject Row Handlers
  const handleItemChange = (index, field, value) => {
    const updated = [...basketFormData.items];
    updated[index] = { ...updated[index], [field]: value };
    setBasketFormData({ ...basketFormData, items: updated });
  };

  const handleAddRow = () => {
    setBasketFormData({
      ...basketFormData,
      items: [...basketFormData.items, { code: '', name: '', credits: 4 }],
    });
  };

  const handleRemoveRow = (index) => {
    if (basketFormData.items.length === 1) return;
    const updated = basketFormData.items.filter((_, i) => i !== index);
    setBasketFormData({ ...basketFormData, items: updated });
  };

  // Save Master Basket (Idempotent, Duplicate-Guarded & Synced across Portals)
  const handleSaveBasket = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || actionLoading) return;

    if (!navigator.onLine) {
      showToast('error', 'Internet connection lost! Changes were NOT saved to the database.');
      return;
    }

    if (editingBasketId && !hasUnsavedChanges) {
      showToast('error', 'Already saved! Make a change before saving again.');
      return;
    }

    const cleanBatch = basketFormData.admission_batch.trim();
    const cleanSem = basketFormData.semester.trim();
    const cleanScheme = basketFormData.curriculum_scheme.trim();

    if (!cleanBatch || !cleanSem) {
      showToast('error', 'Admission Batch and Semester are required.');
      return;
    }

    const invalidRow = basketFormData.items.find(
      (item) => !item.code.trim() || !item.name.trim()
    );
    if (invalidRow) {
      showToast('error', 'Please fill in both Subject Code and Title for all rows.');
      return;
    }

    // Check duplicate subject codes inside the submitted list
    const seenCodes = new Set();
    for (const item of basketFormData.items) {
      const upperCode = item.code.trim().toUpperCase();
      if (seenCodes.has(upperCode)) {
        showToast('error', `Duplicate subject code '${upperCode}' detected in your list.`);
        return;
      }
      seenCodes.add(upperCode);
    }

    submitLockRef.current = true;
    setActionLoading(true);
    try {
      const computedYearOfStudy = resolveYearOfStudy(cleanSem);

      for (const item of basketFormData.items) {
        const payload = {
          semester: cleanSem,
          year_of_study: computedYearOfStudy,
          admission_batch: cleanBatch,
          curriculum_scheme: cleanScheme || '2024 scheme',
          subject_type: 'CORE',
          name: item.name.trim(),
          code: item.code.trim().toUpperCase(),
          credits: parseInt(item.credits, 10) || 4,
        };
        await manualCreateSubject(payload);
      }

      setInitialFormSnapshot(JSON.stringify(basketFormData));
      showToast(
        'success',
        `Batch ${cleanBatch} Semester ${cleanSem} pool saved & synced to Department Basket!`
      );
      setShowBasketModal(false);
      window.dispatchEvent(new CustomEvent('basket-catalogue-changed'));
      await loadMasterCatalog();
    } catch (err) {
      showToast(
        'error',
        err.response?.data?.detail ||
          err.response?.data?.error ||
          'Failed to save basket configuration.'
      );
    } finally {
      submitLockRef.current = false;
      setActionLoading(false);
    }
  };

  // Remove stale or deleted item from local baskets state immediately
  const pruneDeletedItemFromState = (itemId) => {
    setBaskets((prev) =>
      prev.map((basket) => {
        if (!Array.isArray(basket.subjects)) return basket;
        const nextSubjects = basket.subjects.filter((s) => s.item_id !== itemId);
        if (nextSubjects.length === basket.subjects.length) return basket;
        return {
          ...basket,
          subjects: nextSubjects,
          subjects_count: nextSubjects.length,
        };
      })
    );
  };

  // Delete Individual Subject
  const handleDeleteSubject = async (itemId, code) => {
    if (!itemId || submitLockRef.current || actionLoading || deletingItemId === itemId) return;
    if (!window.confirm(`Remove ${code} from this semester pool?`)) return;

    submitLockRef.current = true;
    setActionLoading(true);
    setDeletingItemId(itemId);
    try {
      const res = await hodService.removeSubjectFromBasket(itemId);
      pruneDeletedItemFromState(itemId);
      if (res?.not_found) {
        showToast('success', `Subject ${code} was already removed. Catalog synced.`);
      } else {
        showToast('success', res?.detail || `Subject ${code} removed from College & Department baskets.`);
      }
      window.dispatchEvent(new CustomEvent('basket-catalogue-changed'));
      await loadMasterCatalog();
    } catch (err) {
      if (err?.response?.status === 404) {
        pruneDeletedItemFromState(itemId);
        showToast('success', `Subject ${code} was already removed. Catalog synced.`);
      } else {
        showToast('error', err.response?.data?.detail || err.message || 'Failed to remove subject.');
      }
    } finally {
      setDeletingItemId(null);
      submitLockRef.current = false;
      setActionLoading(false);
    }
  };

  // Delete Entire Semester Basket
  const handleDeleteBasket = async () => {
    if (!deleteConfirmBasket || submitLockRef.current || actionLoading) return;

    submitLockRef.current = true;
    setActionLoading(true);
    try {
      const res = await hodService.deleteSemesterBasket(deleteConfirmBasket.id);
      showToast('success', res?.detail || 'Semester basket deleted successfully.');
      setDeleteConfirmBasket(null);
      window.dispatchEvent(new CustomEvent('basket-catalogue-changed'));
      await loadMasterCatalog();
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Failed to delete semester basket.');
      setDeleteConfirmBasket(null);
    } finally {
      submitLockRef.current = false;
      setActionLoading(false);
    }
  };

  // Direct navigation to Department Basket passing active Batch, Semester & Scheme
  const handleProceedToDepartmentBasket = () => {
    if (!currentBasket) {
      navigate('/hod/course-basket');
      return;
    }
    const params = new URLSearchParams();
    if (currentBasket.academic_year && currentBasket.academic_year !== 'College Level') {
      params.set('batch', currentBasket.academic_year);
    }
    if (currentBasket.semester_number) {
      params.set('semester', String(currentBasket.semester_number));
    }
    if (currentBasket.curriculum_scheme) {
      params.set('scheme', currentBasket.curriculum_scheme);
    }
    const qs = params.toString();
    navigate(qs ? `/hod/course-basket?${qs}` : '/hod/course-basket');
  };

  const modalAllowedSemesters = getAllowedSemestersForBatch(basketFormData.admission_batch);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 sm:space-y-6 pb-16 sm:pb-20 px-3 sm:px-0 font-sans text-slate-800 overflow-x-hidden">
      {/* 1. Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-xl bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
            <ShoppingBag className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-snug">
              College Course Basket (Master Pool)
            </h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5 leading-relaxed">
              Configure syllabus pools for Admin-enabled admission batches and semesters. Saved courses auto-sync to Department Baskets &amp; Student Registration.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            onClick={loadMasterCatalog}
            disabled={loading}
            className="flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            onClick={openCreateModal}
            disabled={loading}
            className="flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Configure Semester Pool</span>
          </button>
        </div>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 sm:p-4 rounded-xl text-xs font-bold flex items-start sm:items-center gap-2 border animate-fadeIn ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
          )}
          <span className="break-words">{feedback.text}</span>
        </div>
      )}

      {/* Admin Governance Notice if no batches are enabled */}
      {!loading && availableBatches.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold">Waiting for System Admin Activation</p>
            <p className="mt-0.5 text-amber-800">
              No admission batch or semester has been switched ON for the HOD Portal yet. Once System Admin activates a batch/semester, it will appear here automatically.
            </p>
          </div>
        </div>
      )}

      {/* 2. Top Filter Controls (Driven by Admin-Enabled Batches & Semesters) */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shadow-xs">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0">
            <span className="text-[11px] sm:text-xs font-bold text-slate-500 whitespace-nowrap">
              Admission Batch:
            </span>
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All Enabled Batches</option>
              {availableBatches.map((b) => (
                <option key={`batch-filter-${b}`} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0">
            <span className="text-[11px] sm:text-xs font-bold text-slate-500 whitespace-nowrap">
              Semester:
            </span>
            <select
              value={selectedSem}
              onChange={(e) => setSelectedSem(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All Semesters</option>
              {availableFilterSemesters.map((s) => (
                <option key={`sem-filter-${s}`} value={s}>
                  Semester {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-xs font-bold text-slate-500 text-right sm:text-left">
          Showing <span className="text-teal-800">{filteredBaskets.length}</span> Configured Semesters
        </div>
      </div>

      {/* 3. Semester Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
        {filteredBaskets.map((basket) => {
          const isSelected = currentBasket?.id === basket.id;
          return (
            <div
              key={`basket-card-${basket.id}`}
              onClick={() => setActiveBasketId(basket.id)}
              className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between min-w-0 ${
                isSelected
                  ? 'bg-teal-900 text-white border-teal-900 shadow-md ring-2 ring-teal-500/30'
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-800 shadow-2xs'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md whitespace-nowrap ${
                      isSelected
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-teal-50 text-teal-800 border border-teal-200'
                    }`}
                  >
                    Semester {basket.semester_number}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(basket);
                      }}
                      className={`p-1.5 rounded-lg transition cursor-pointer ${
                        isSelected
                          ? 'text-teal-300 hover:text-white hover:bg-teal-800'
                          : 'text-slate-400 hover:text-teal-700 hover:bg-slate-100'
                      }`}
                      title="Edit Basket & Subjects"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmBasket(basket);
                      }}
                      className={`p-1.5 rounded-lg transition cursor-pointer ${
                        isSelected
                          ? 'text-teal-300 hover:text-white hover:bg-teal-800'
                          : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                      }`}
                      title="Delete Basket"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="font-bold text-sm mt-3 truncate">
                  {basket.name || `Semester ${basket.semester_number} Pool`}
                </h3>
                <p
                  className={`text-[11px] font-medium mt-0.5 truncate ${
                    isSelected ? 'text-teal-200' : 'text-slate-400'
                  }`}
                >
                  Batch: {basket.academic_year || 'College Level'}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100/20 flex items-center justify-between text-xs font-bold gap-2">
                <span className="truncate">
                  {basket.subjects_count || basket.subjects?.length || 0} Subjects
                </span>
                <span className="flex items-center gap-1 text-[11px] shrink-0">
                  {isSelected ? 'Active Pool' : 'Select'} <ArrowRight className="w-3 h-3" />
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. Active Semester Table View */}
      {currentBasket ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/50">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
                  Semester {currentBasket.semester_number} Pool
                </span>
                <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
                  {currentBasket.name}
                </h2>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-1">
                Scheme: <strong className="text-slate-700">{currentBasket.curriculum_scheme}</strong>{' '}
                · Batch: <strong className="text-slate-700">{currentBasket.academic_year}</strong>
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search code or title..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-2 sm:py-1.5 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 w-full sm:w-52 font-medium"
                />
              </div>

              <button
                onClick={() => openEditModal(currentBasket)}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add / Edit Subjects</span>
              </button>
            </div>
          </div>

          {/* Mobile Card View (< md) */}
          <div className="md:hidden divide-y divide-slate-100">
            {currentSubjects.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-400 leading-relaxed">
                No subjects configured for Semester {currentBasket.semester_number}. Tap &quot;Add / Edit Subjects&quot; to insert courses.
              </div>
            ) : (
              currentSubjects.map((sub, idx) => (
                <div
                  key={`mob-row-${sub.item_id || idx}`}
                  className="p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-slate-400">{idx + 1}.</span>
                      <span className="font-mono font-bold text-teal-900 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 text-[11px]">
                        {sub.code}
                      </span>
                      <span className="text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                        {sub.credits} Credits
                      </span>
                    </div>
                    <div className="font-bold text-xs text-slate-900 leading-snug break-words">
                      {sub.name}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={actionLoading || deletingItemId === sub.item_id}
                    onClick={() => handleDeleteSubject(sub.item_id, sub.code)}
                    className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    title="Remove Subject"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-black uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Subject Code</th>
                  <th className="py-3 px-4">Subject Title</th>
                  <th className="py-3 px-4">Credits</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {currentSubjects.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      No subjects configured for Semester {currentBasket.semester_number}. Click &quot;Add / Edit Subjects&quot; to insert courses.
                    </td>
                  </tr>
                ) : (
                  currentSubjects.map((sub, idx) => (
                    <tr key={`tbl-row-${sub.item_id || idx}`} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4 text-slate-400 font-bold">{idx + 1}</td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-teal-900 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                          {sub.code}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900 max-w-md truncate">
                        {sub.name}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-700">
                        {sub.credits} Credits
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={actionLoading || deletingItemId === sub.item_id}
                          onClick={() => handleDeleteSubject(sub.item_id, sub.code)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          title="Remove Subject"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Direct Action Footer */}
          <div className="p-4 sm:p-5 bg-slate-50/80 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-xs font-black text-slate-900">
                Next Step: Department Basket Configuration
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Open <strong>{currentBasket.academic_year} · Semester {currentBasket.semester_number}</strong> directly in Department Basket to classify offered papers for Class Teachers &amp; Students.
              </p>
            </div>
            <button
              type="button"
              onClick={handleProceedToDepartmentBasket}
              className="w-full sm:w-auto px-5 py-2.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs"
            >
              <span>Continue to Department Basket</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white p-8 sm:p-12 text-center rounded-2xl border border-slate-200 text-slate-400 text-xs leading-relaxed">
          No semester pools configured yet. Click &quot;Configure Semester Pool&quot; above to add subjects for an Admin-enabled batch.
        </div>
      )}

      {/* 5. MASTER MODAL: STRICTLY ADMIN-ENABLED BATCHES & SEMESTERS */}
      {showBasketModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {editingBasketId
                    ? `Edit Semester ${basketFormData.semester} Pool`
                    : 'Configure Admin-Enabled Semester Pool'}
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                  Only admission batches and semesters enabled by System Admin are listed below.
                </p>
              </div>
              <button
                onClick={() => setShowBasketModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBasket} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 sm:p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Admission Batch *</label>
                  <select
                    disabled={Boolean(editingBasketId)}
                    value={basketFormData.admission_batch}
                    onChange={(e) => handleModalBatchSelect(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-bold focus:border-teal-700 text-xs cursor-pointer disabled:bg-slate-100"
                  >
                    {availableBatches.map((b) => (
                      <option key={`modal-batch-${b}`} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Enabled Semester *</label>
                  <select
                    disabled={Boolean(editingBasketId)}
                    value={basketFormData.semester}
                    onChange={(e) =>
                      setBasketFormData({ ...basketFormData, semester: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-bold focus:border-teal-700 text-xs cursor-pointer disabled:bg-slate-100"
                  >
                    {modalAllowedSemesters.map((s) => (
                      <option key={`modal-sem-${s}`} value={s}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Curriculum Scheme *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2024 scheme"
                    value={basketFormData.curriculum_scheme}
                    onChange={(e) =>
                      setBasketFormData({ ...basketFormData, curriculum_scheme: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-semibold focus:border-teal-700 text-xs"
                  />
                </div>
              </div>

              {/* Dynamic Subject Rows */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-slate-800 text-xs">Semester Subjects:</h4>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:text-teal-900 bg-teal-50 border border-teal-200 px-2.5 py-1.5 sm:py-1 rounded-lg transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" /> Add Another Subject
                  </button>
                </div>

                <div className="space-y-2.5 max-h-64 sm:max-h-60 overflow-y-auto pr-1">
                  {basketFormData.items.map((item, idx) => (
                    <div
                      key={`row-${idx}`}
                      className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 sm:p-2 bg-slate-50/70 border border-slate-200 rounded-xl"
                    >
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <div className="flex-1 sm:w-36 sm:flex-initial">
                          <input
                            type="text"
                            required
                            placeholder="Code (e.g. BCA101)"
                            value={item.code}
                            onChange={(e) => handleItemChange(idx, 'code', e.target.value)}
                            className="w-full px-2.5 py-2 sm:py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold uppercase outline-none focus:border-teal-700 text-xs"
                          />
                        </div>

                        <div className="w-20 sm:hidden">
                          <input
                            type="number"
                            min="1"
                            max="8"
                            placeholder="Cr"
                            value={item.credits}
                            onChange={(e) => handleItemChange(idx, 'credits', e.target.value)}
                            className="w-full px-2 py-2 bg-white border border-slate-200 rounded-lg font-bold text-center outline-none focus:border-teal-700 text-xs"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          disabled={basketFormData.items.length === 1}
                          className="sm:hidden p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30 rounded-lg transition cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex-1">
                        <input
                          type="text"
                          required
                          placeholder="Subject Title (e.g. Computer Fundamentals)"
                          value={item.name}
                          onChange={(e) => handleItemChange(idx, 'name', e.target.value)}
                          className="w-full px-2.5 py-2 sm:py-1.5 bg-white border border-slate-200 rounded-lg font-semibold outline-none focus:border-teal-700 text-xs"
                        />
                      </div>

                      <div className="hidden sm:block w-20 shrink-0">
                        <input
                          type="number"
                          min="1"
                          max="8"
                          placeholder="Credits"
                          value={item.credits}
                          onChange={(e) => handleItemChange(idx, 'credits', e.target.value)}
                          className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg font-bold text-center outline-none focus:border-teal-700 text-xs"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveRow(idx)}
                        disabled={basketFormData.items.length === 1}
                        className="hidden sm:block p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 rounded-lg transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Modal Actions */}
              <div className="pt-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBasketModal(false)}
                  className="px-4 py-2.5 sm:py-2 border border-slate-200 rounded-xl text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer text-center"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || (Boolean(editingBasketId) && !hasUnsavedChanges)}
                  className="px-5 py-2.5 sm:py-2 bg-teal-800 hover:bg-teal-900 text-white font-bold rounded-xl flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
                >
                  {actionLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {Boolean(editingBasketId) && !hasUnsavedChanges
                      ? 'Saved (No Changes)'
                      : 'Save Semester Pool'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Modal: Delete Basket Confirmation */}
      {deleteConfirmBasket && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-100">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Delete Semester {deleteConfirmBasket.semester_number} Master Pool?
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Are you sure you want to delete this pool? Active student enrollments will prevent accidental data loss.
              </p>
            </div>
            <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmBasket(null)}
                className="px-4 py-2.5 sm:py-2 border border-slate-200 rounded-xl text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer text-center"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleDeleteBasket}
                className="px-4 py-2.5 sm:py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
              >
                {actionLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}