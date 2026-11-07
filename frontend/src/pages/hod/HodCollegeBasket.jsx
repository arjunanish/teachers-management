import React, { useState, useEffect, useMemo } from 'react';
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
  BookOpen,
  ArrowRight
} from 'lucide-react';
import { hodService, manualCreateSubject } from '../../api/hodService';

export default function HodCollegeBasket() {
  const [baskets, setBaskets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Top Filters
  const [selectedBatch, setSelectedBatch] = useState('ALL');
  const [selectedSem, setSelectedSem] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Active Selected Basket
  const [activeBasketId, setActiveBasketId] = useState(null);

  // Modal States
  const [showBasketModal, setShowBasketModal] = useState(false);
  const [editingBasketId, setEditingBasketId] = useState(null);
  const [deleteConfirmBasket, setDeleteConfirmBasket] = useState(null);

  // Master Form State (Free-text batch, sem, scheme; Clean Subject rows without paper_type)
  const [basketFormData, setBasketFormData] = useState({
    admission_batch: '',
    semester: '1',
    curriculum_scheme: '2024 scheme',
    items: [
      { code: '', name: '', credits: 4 }
    ]
  });

  // Load Master Catalog
  const loadMasterCatalog = async () => {
    try {
      setLoading(true);
      const data = await hodService.getCollegeCatalogue();
      const basketList = Array.isArray(data) ? data : [];
      setBaskets(basketList);

      if (basketList.length > 0 && !activeBasketId) {
        setActiveBasketId(basketList[0].id);
      }
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        text: err.response?.data?.detail || 'Failed to load college basket catalogue.' 
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMasterCatalog();
  }, []);

  // Collect all unique batches from existing baskets for filter & quick datalist suggestions
  const existingBatches = useMemo(() => {
    const set = new Set();
    baskets.forEach(b => {
      if (b.academic_year && b.academic_year !== 'College Level') {
        set.add(b.academic_year);
      }
    });
    return Array.from(set).sort();
  }, [baskets]);

  // Filtered Baskets by Top Filter Bar
  const filteredBaskets = useMemo(() => {
    return baskets.filter(b => {
      const matchBatch = selectedBatch === 'ALL' || b.academic_year === selectedBatch;
      const matchSem = selectedSem === 'ALL' || String(b.semester_number) === String(selectedSem);
      return matchBatch && matchSem;
    });
  }, [baskets, selectedBatch, selectedSem]);

  // Current Active Basket Object
  const currentBasket = useMemo(() => {
    return baskets.find(b => b.id === activeBasketId) || filteredBaskets[0] || null;
  }, [baskets, activeBasketId, filteredBaskets]);

  // Filter subjects in active table view
  const currentSubjects = useMemo(() => {
    if (!currentBasket || !Array.isArray(currentBasket.subjects)) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return currentBasket.subjects;
    return currentBasket.subjects.filter(s => 
      s.code?.toLowerCase().includes(q) || 
      s.name?.toLowerCase().includes(q)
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

  // Open Modal to create a new semester basket (Prefills active batch if selected)
  const openCreateModal = () => {
    setEditingBasketId(null);
    const defaultBatch = (selectedBatch !== 'ALL' ? selectedBatch : (existingBatches[0] || '2024-2027'));
    setBasketFormData({
      admission_batch: defaultBatch,
      semester: '1',
      curriculum_scheme: currentBasket?.curriculum_scheme || '2024 scheme',
      items: [
        { code: '', name: '', credits: 4 }
      ]
    });
    setShowBasketModal(true);
  };

  // Open Modal to Edit existing semester basket
  const openEditModal = (basket) => {
    setEditingBasketId(basket.id);
    const existingItems = Array.isArray(basket.subjects) && basket.subjects.length > 0
      ? basket.subjects.map(s => ({
          id: s.item_id,
          code: s.code || '',
          name: s.name || '',
          credits: s.credits || 4
        }))
      : [{ code: '', name: '', credits: 4 }];

    setBasketFormData({
      admission_batch: basket.academic_year || '',
      semester: String(basket.semester_number || '1'),
      curriculum_scheme: basket.curriculum_scheme || '2024 scheme',
      items: existingItems
    });
    setShowBasketModal(true);
  };

  // Dynamic Subject Row Handlers
  const handleItemChange = (index, field, value) => {
    const updated = [...basketFormData.items];
    updated[index][field] = value;
    setBasketFormData({ ...basketFormData, items: updated });
  };

  const handleAddRow = () => {
    setBasketFormData({
      ...basketFormData,
      items: [...basketFormData.items, { code: '', name: '', credits: 4 }]
    });
  };

  const handleRemoveRow = (index) => {
    if (basketFormData.items.length === 1) return;
    const updated = basketFormData.items.filter((_, i) => i !== index);
    setBasketFormData({ ...basketFormData, items: updated });
  };

  // Save Master Basket (Creates batch on the fly if new)
  const handleSaveBasket = async (e) => {
    e.preventDefault();

    const cleanBatch = basketFormData.admission_batch.trim();
    const cleanSem = basketFormData.semester.trim();
    const cleanScheme = basketFormData.curriculum_scheme.trim();

    if (!cleanBatch) {
      setFeedback({ type: 'error', text: 'Admission Batch is required (e.g., 2024-2027 or 2027-2032).' });
      return;
    }

    if (!cleanSem) {
      setFeedback({ type: 'error', text: 'Semester number is required.' });
      return;
    }

    const invalidRow = basketFormData.items.find(item => !item.code.trim() || !item.name.trim());
    if (invalidRow) {
      setFeedback({ type: 'error', text: 'Please fill in both Subject Code and Title for all added subjects.' });
      return;
    }

    try {
      setActionLoading(true);
      const computedYearOfStudy = resolveYearOfStudy(cleanSem);

      // Save all subjects into the college basket pool
      for (const item of basketFormData.items) {
        const payload = {
          semester: cleanSem,
          year_of_study: computedYearOfStudy,
          admission_batch: cleanBatch,
          curriculum_scheme: cleanScheme || '2024 scheme',
          subject_type: 'CORE', // Default master placeholder; classification happens in Department Basket
          name: item.name.trim(),
          code: item.code.trim().toUpperCase(),
          credits: parseInt(item.credits, 10) || 4
        };
        await manualCreateSubject(payload);
      }

      setFeedback({ 
        type: 'success', 
        text: `Batch ${cleanBatch} - Semester ${cleanSem} pool saved successfully!` 
      });
      setShowBasketModal(false);
      await loadMasterCatalog();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        text: err.response?.data?.detail || err.response?.data?.error || 'Failed to save basket configuration.' 
      });
    } finally {
      setActionLoading(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  // Delete Individual Subject
  const handleDeleteSubject = async (itemId, code) => {
    if (!window.confirm(`Are you sure you want to remove ${code} from this semester pool?`)) return;
    try {
      setActionLoading(true);
      await hodService.removeSubjectFromBasket(itemId);
      setFeedback({ type: 'success', text: `Subject ${code} removed.` });
      await loadMasterCatalog();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        text: err.response?.data?.detail || 'Failed to remove subject.' 
      });
    } finally {
      setActionLoading(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  // Delete Entire Semester Basket
  const handleDeleteBasket = async () => {
    if (!deleteConfirmBasket) return;
    try {
      setActionLoading(true);
      const res = await hodService.deleteSemesterBasket(deleteConfirmBasket.id);
      setFeedback({ type: 'success', text: res?.detail || 'Semester basket deleted successfully.' });
      setDeleteConfirmBasket(null);
      await loadMasterCatalog();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        text: err.response?.data?.detail || 'Failed to delete semester basket.' 
      });
      setDeleteConfirmBasket(null);
    } finally {
      setActionLoading(false);
      setTimeout(() => setFeedback(null), 5000);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 pb-20 font-sans text-slate-800">
      
      {/* 1. Header Bar with Direct "Add New Semester" Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-teal-50 text-teal-800 border border-teal-200">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              College Course Basket (Master Pool)
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              Enter and manage university course syllabus pools for all admission batches and semesters.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={loadMasterCatalog}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>

          <button
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold shadow-xs transition"
          >
            <Plus className="w-4 h-4" /> Add New Semester
          </button>
        </div>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div className={`p-4 rounded-xl text-xs font-bold flex items-center gap-2 border animate-fadeIn ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border-rose-200'
        }`}>
          {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 2. Top Filter Controls */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500">Admission Batch:</span>
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All Batches</option>
              {existingBatches.map(b => (
                <option key={`batch-filter-${b}`} value={b}>{b}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500">Semester:</span>
            <select
              value={selectedSem}
              onChange={(e) => setSelectedSem(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All Semesters</option>
              {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                <option key={`sem-filter-${s}`} value={s}>Semester {s}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-xs font-bold text-slate-500">
          Showing <span className="text-teal-800">{filteredBaskets.length}</span> Configured Semesters
        </div>
      </div>

      {/* 3. Semester Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {filteredBaskets.map((basket) => {
          const isSelected = currentBasket?.id === basket.id;
          return (
            <div
              key={`basket-card-${basket.id}`}
              onClick={() => setActiveBasketId(basket.id)}
              className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between ${
                isSelected 
                  ? 'bg-teal-900 text-white border-teal-900 shadow-md ring-2 ring-teal-500/30' 
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-800 shadow-2xs'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md ${
                    isSelected ? 'bg-teal-800 text-teal-100' : 'bg-teal-50 text-teal-800 border border-teal-200'
                  }`}>
                    Semester {basket.semester_number}
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(basket);
                      }}
                      className={`p-1.5 rounded-lg transition ${
                        isSelected ? 'text-teal-300 hover:text-white hover:bg-teal-800' : 'text-slate-400 hover:text-teal-700 hover:bg-slate-100'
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
                      className={`p-1.5 rounded-lg transition ${
                        isSelected ? 'text-teal-300 hover:text-white hover:bg-teal-800' : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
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
                <p className={`text-[11px] font-medium mt-0.5 ${isSelected ? 'text-teal-200' : 'text-slate-400'}`}>
                  Batch: {basket.academic_year || 'College Level'}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100/20 flex items-center justify-between text-xs font-bold">
                <span>{basket.subjects_count || basket.subjects?.length || 0} Subjects</span>
                <span className="flex items-center gap-1 text-[11px]">
                  {isSelected ? 'Active Pool' : 'Select'} <ArrowRight className="w-3 h-3" />
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. Active Semester Table View (Code, Title, Credits) */}
      {currentBasket ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-teal-50 text-teal-800 border border-teal-200">
                  Semester {currentBasket.semester_number} Pool
                </span>
                <h2 className="text-base font-black text-slate-900">
                  {currentBasket.name}
                </h2>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Scheme: <strong className="text-slate-700">{currentBasket.curriculum_scheme}</strong> · Batch: <strong className="text-slate-700">{currentBasket.academic_year}</strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search code or title..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 w-52 font-medium"
                />
              </div>

              <button
                onClick={() => openEditModal(currentBasket)}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold transition shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" /> Add / Edit Subjects
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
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
                      No subjects configured for Semester {currentBasket.semester_number}. Click "Add / Edit Subjects" to insert courses.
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
                          onClick={() => handleDeleteSubject(sub.item_id, sub.code)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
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
        </div>
      ) : (
        <div className="bg-white p-12 text-center rounded-2xl border border-slate-200 text-slate-400 text-xs">
          No semester pools found for the active filter. Click "Add New Semester" to create one.
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. MASTER MODAL: TEXT INPUTS FOR BATCH, SEMESTER, SCHEME & DYNAMIC ROWS   */}
      {/* ========================================================================= */}
      {showBasketModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingBasketId ? `Edit Semester ${basketFormData.semester} Pool` : 'Add New Semester Course Pool'}
                </h3>
                <p className="text-xs text-slate-400">
                  Type the batch name and semester, then add all syllabus subjects.
                </p>
              </div>
              <button onClick={() => setShowBasketModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBasket} className="space-y-4 text-xs">
              {/* Batch, Semester, Scheme as editable text inputs with suggestions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Admission Batch *</label>
                  <input
                    type="text"
                    required
                    list="batch-suggestions"
                    placeholder="e.g. 2024-2027 or 2027-2032"
                    value={basketFormData.admission_batch}
                    onChange={(e) => setBasketFormData({ ...basketFormData, admission_batch: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-semibold focus:border-teal-700 text-xs"
                  />
                  <datalist id="batch-suggestions">
                    {existingBatches.map(b => (
                      <option key={`dl-${b}`} value={b} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Semester *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    max="10"
                    placeholder="e.g. 1, 2, 3..."
                    value={basketFormData.semester}
                    onChange={(e) => setBasketFormData({ ...basketFormData, semester: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-semibold focus:border-teal-700 text-xs"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Curriculum Scheme *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2024 scheme"
                    value={basketFormData.curriculum_scheme}
                    onChange={(e) => setBasketFormData({ ...basketFormData, curriculum_scheme: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none font-semibold focus:border-teal-700 text-xs"
                  />
                </div>
              </div>

              {/* Dynamic Subject Rows (Code, Title, Credits) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-800 text-xs">Semester Subjects:</h4>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:text-teal-900 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg transition"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Another Subject
                  </button>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {basketFormData.items.map((item, idx) => (
                    <div key={`row-${idx}`} className="flex items-center gap-2 p-2 bg-slate-50/70 border border-slate-200 rounded-xl">
                      <div className="w-36 shrink-0">
                        <input
                          type="text"
                          required
                          placeholder="Code (e.g. BCA101)"
                          value={item.code}
                          onChange={(e) => handleItemChange(idx, 'code', e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold uppercase outline-none focus:border-teal-700 text-xs"
                        />
                      </div>

                      <div className="flex-1">
                        <input
                          type="text"
                          required
                          placeholder="Subject Title (e.g. Computer Fundamentals)"
                          value={item.name}
                          onChange={(e) => handleItemChange(idx, 'name', e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-semibold outline-none focus:border-teal-700 text-xs"
                        />
                      </div>

                      <div className="w-20 shrink-0">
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
                        className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 rounded-lg transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Modal Actions */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBasketModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-teal-800 hover:bg-teal-900 text-white font-bold rounded-xl flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Save Semester Pool
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Modal: Delete Basket Confirmation */}
      {deleteConfirmBasket && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-100">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Delete Semester {deleteConfirmBasket.semester_number} Master Pool?
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to delete this pool? Active student enrollments will prevent accidental data loss.
              </p>
            </div>
            <div className="pt-3 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmBasket(null)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-semibold hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleDeleteBasket}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}