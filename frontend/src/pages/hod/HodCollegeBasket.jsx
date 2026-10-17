import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  ShoppingBag, 
  Plus, 
  CheckCircle2, 
  Loader2, 
  BookOpen, 
  Calendar, 
  Building, 
  Check, 
  X, 
  Pencil, 
  ArrowRight, 
  Layers, 
  Trash2, 
  Bell,
  Eye,
  Search
} from 'lucide-react';
import { hodService, manualCreateSubject } from '../../api/hodService';
import apiClient from '../../api/client';

export default function HodCollegeBasket() {
  const navigate = useNavigate();

  // Screen View: 'OVERVIEW' | 'ADD_COURSE' | 'EDIT_COURSE' | 'SAVED_OVERVIEW'
  const [viewMode, setViewMode] = useState('OVERVIEW');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Authenticated Department Context
  const [departmentInfo, setDepartmentInfo] = useState({ name: 'Department of BCA', code: 'BCA' });
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: []
  });

  // All Saved Baskets (Catalogue from DB)
  const [allSavedBaskets, setAllSavedBaskets] = useState([]);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [filterYear, setFilterYear] = useState('ALL');
  const [filterBatch, setFilterBatch] = useState('ALL');

  // Overview Active Basket Filters
  const [selectedSemester, setSelectedSemester] = useState(5);
  const [selectedScheme, setSelectedScheme] = useState('2025 scheme');
  const [selectedBatch, setSelectedBatch] = useState('2024-2027');
  const [selectedYearOfStudy, setSelectedYearOfStudy] = useState('Year 3');

  // Persisted Database Records for Active Context
  const [activeBasketId, setActiveBasketId] = useState(null);
  const [basketSubjects, setBasketSubjects] = useState([]);

  // In-Memory Draft Queue for Step 1 & 2 Workflow
  const [draftSubjects, setDraftSubjects] = useState([]);
  const [editingDraftId, setEditingDraftId] = useState(null);
  const [existingBasketNotice, setExistingBasketNotice] = useState(null);

  const getYearNameForSemester = useCallback((sem) => {
    const s = parseInt(sem, 10) || 1;
    const y = Math.floor((s - 1) / 2) + 1;
    const names = {
      1: 'First Year',
      2: 'Second Year',
      3: 'Third Year',
      4: 'Fourth Year',
      5: 'Fifth Year'
    };
    return names[y] || `Year ${y}`;
  }, []);

  // Form State
  const [formValues, setFormValues] = useState({
    semester: 'Semester 5',
    year_of_study: 'Third Year',
    admission_batch: '2024-2027',
    curriculum_scheme: '2025 scheme',
    subject_type: 'Core',
    name: '',
    code: '',
    credits: 4
  });

  // 1. Initial Load: Academic Structure & Metadata
  const loadSavedStructure = useCallback(async () => {
    try {
      setLoading(true);
      const res = await hodService.getSavedStructure();
      if (res && res.department) {
        setDepartmentInfo(res.department);
        setSavedStructure({
          admission_batches: res.admission_batches || [],
          years_of_study: res.years_of_study || [],
          semesters: res.semesters || [],
          curriculum_schemes: res.curriculum_schemes || []
        });
      }

      // Fetch all saved baskets to populate the overview table
      const basketsList = await hodService.getCourseBaskets();
      setAllSavedBaskets(basketsList || []);
    } catch (err) {
      console.warn('Notice loading structure:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSavedStructure();
  }, [loadSavedStructure]);

  // 2. Fetch Persisted Subjects for Active Context
  const fetchSemesterSubjects = useCallback(async () => {
    try {
      setLoading(true);
      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme
      });

      if (res && res.id) {
        setActiveBasketId(res.id);
        if (res.year_of_study) {
          setSelectedYearOfStudy(`Year ${res.year_of_study}`);
        }
        if (res.admission_batch) {
          setSelectedBatch(res.admission_batch);
        }
        if (res.curriculum_scheme) {
          setSelectedScheme(res.curriculum_scheme);
        }

        const mapped = (res.subjects || res.items || []).map(it => ({
          id: it.id,
          basket_item_id: it.basket_item_id || it.id,
          code: it.code || it.subject_code,
          name: it.name || it.subject_name,
          subject_type: it.subject_type || it.paper_type || 'Core',
          credits: it.credits || 4
        }));
        setBasketSubjects(mapped);
      } else {
        setActiveBasketId(null);
        setBasketSubjects([]);
      }
    } catch (err) {
      setActiveBasketId(null);
      setBasketSubjects([]);
    } finally {
      setLoading(false);
    }
  }, [selectedSemester, selectedBatch, selectedScheme]);

  useEffect(() => {
    fetchSemesterSubjects();
  }, [fetchSemesterSubjects]);

  // Dynamic Metrics for Overview Table
  const totalCredits = useMemo(() => {
    return basketSubjects.reduce((acc, s) => acc + (parseInt(s.credits, 10) || 0), 0);
  }, [basketSubjects]);

  // Dynamic Metrics for Draft Queue
  const draftTotalCredits = useMemo(() => {
    return draftSubjects.reduce((acc, s) => acc + (parseInt(s.credits, 10) || 0), 0);
  }, [draftSubjects]);

  // Filtered Saved Baskets List for Overview Table
  const filteredBaskets = useMemo(() => {
    return allSavedBaskets.filter(b => {
      const yearMatch = filterYear === 'ALL' || String(b.year_of_study) === String(filterYear);
      const batchMatch = filterBatch === 'ALL' || b.admission_batch === filterBatch || b.academic_year_name === filterBatch;
      const searchMatch = !catalogSearch.trim() || 
        b.name?.toLowerCase().includes(catalogSearch.toLowerCase()) ||
        String(b.semester_number).includes(catalogSearch) ||
        b.curriculum_scheme?.toLowerCase().includes(catalogSearch.toLowerCase());
      return yearMatch && batchMatch && searchMatch;
    });
  }, [allSavedBaskets, filterYear, filterBatch, catalogSearch]);

  // Select a basket directly from the Saved Baskets table
  const handleSelectBasketFromList = (basket) => {
    setSelectedSemester(basket.semester_number);
    setSelectedYearOfStudy(`Year ${basket.year_of_study}`);
    setSelectedBatch(basket.admission_batch || basket.academic_year_name);
    if (basket.curriculum_scheme) {
      setSelectedScheme(basket.curriculum_scheme);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Open Add Course Screen
  const handleOpenAddCourse = () => {
    setEditingDraftId(null);
    const initialSem = `Semester ${selectedSemester}`;
    const initialYear = getYearNameForSemester(selectedSemester);
    const initialBatch = selectedBatch || '2024-2027';
    const initialScheme = selectedScheme || '2025 scheme';

    setFormValues({
      semester: initialSem,
      year_of_study: initialYear,
      admission_batch: initialBatch,
      curriculum_scheme: initialScheme,
      subject_type: 'Core',
      name: '',
      code: '',
      credits: 4
    });

    setDraftSubjects([]);
    setViewMode('ADD_COURSE');
  };

  // Open Edit Screen preloaded with database-persisted items
  const handleOpenEditCourse = (sub) => {
    setEditingDraftId(null);
    setFormValues({
      semester: `Semester ${selectedSemester}`,
      year_of_study: getYearNameForSemester(selectedSemester),
      admission_batch: selectedBatch || '2024-2027',
      curriculum_scheme: selectedScheme || '2025 scheme',
      subject_type: 'Core',
      name: '',
      code: '',
      credits: 4
    });

    setDraftSubjects(
      basketSubjects.map((s, idx) => ({
        draft_id: `persisted_${s.id || idx}`,
        basket_item_id: s.basket_item_id || s.id,
        code: s.code,
        name: s.name,
        subject_type: s.subject_type,
        credits: s.credits
      }))
    );
    setViewMode('EDIT_COURSE');
  };

  // Add subject to draft queue
  const handleAddSubjectToDraft = (e) => {
    e.preventDefault();
    if (!formValues.name.trim() || !formValues.code.trim()) {
      setFeedback({ type: 'error', text: 'Subject Name and Course Code are required.' });
      return;
    }

    const cleanCode = formValues.code.trim().toUpperCase();

    if (editingDraftId) {
      setDraftSubjects(prev =>
        prev.map(item =>
          item.draft_id === editingDraftId
            ? {
                ...item,
                code: cleanCode,
                name: formValues.name.trim(),
                subject_type: formValues.subject_type.trim() || 'Core',
                credits: parseInt(formValues.credits, 10) || 4
              }
            : item
        )
      );
      setEditingDraftId(null);
      setFeedback({ type: 'success', text: `Updated draft subject ${cleanCode}.` });
    } else {
      if (draftSubjects.some(s => s.code === cleanCode)) {
        setFeedback({ type: 'error', text: `Course code ${cleanCode} is already added in this draft.` });
        return;
      }

      const newDraftItem = {
        draft_id: `draft_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        code: cleanCode,
        name: formValues.name.trim(),
        subject_type: formValues.subject_type.trim() || 'Core',
        credits: parseInt(formValues.credits, 10) || 4
      };

      setDraftSubjects(prev => [...prev, newDraftItem]);
      setFeedback({ type: 'success', text: `Added ${cleanCode} to draft basket.` });
    }

    setFormValues(prev => ({
      ...prev,
      name: '',
      code: '',
      subject_type: 'Core',
      credits: 4
    }));
    setTimeout(() => setFeedback(null), 2500);
  };

  const handleEditDraftSubject = (item) => {
    setEditingDraftId(item.draft_id);
    setFormValues(prev => ({
      ...prev,
      name: item.name,
      code: item.code,
      subject_type: item.subject_type,
      credits: item.credits
    }));
  };

  const handleRemoveDraftSubject = (draftId) => {
    setDraftSubjects(prev => prev.filter(s => s.draft_id !== draftId));
    if (editingDraftId === draftId) {
      setEditingDraftId(null);
    }
  };

  // Persist draft basket atomically to PostgreSQL
  const handleSaveCollegeBasket = async () => {
    if (draftSubjects.length === 0) {
      setFeedback({ type: 'error', text: 'Please add at least one subject to the basket before saving.' });
      return;
    }

    try {
      setSaving(true);
      setFeedback(null);

      const targetBatch = formValues.admission_batch.trim();
      const semDigits = formValues.semester.match(/\d+/);
      const targetSem = semDigits ? parseInt(semDigits[0], 10) : selectedSemester;
      const targetScheme = formValues.curriculum_scheme.trim() || '2025 scheme';

      const payload = {
        semester: formValues.semester.trim(),
        year_of_study: formValues.year_of_study.trim(),
        admission_batch: targetBatch,
        curriculum_scheme: targetScheme,
        items: draftSubjects.map(s => ({
          code: s.code,
          name: s.name,
          subject_type: s.subject_type,
          credits: s.credits
        }))
      };

      if (typeof manualCreateSubject === 'function') {
        await manualCreateSubject(payload);
      } else if (hodService && typeof hodService.manualCreateSubject === 'function') {
        await hodService.manualCreateSubject(payload);
      } else {
        await apiClient.post('/academics/course-baskets/manual-create-subject/', payload);
      }

      setSelectedBatch(targetBatch);
      setSelectedSemester(targetSem);
      setSelectedScheme(targetScheme);

      setFeedback({ type: 'success', text: `Semester ${targetSem} basket saved successfully.` });
      await loadSavedStructure();
      await fetchSemesterSubjects();
      setViewMode('SAVED_OVERVIEW');
    } catch (err) {
      console.error('Failed to save manual basket:', err);
      const data = err.response?.data;
      let errorMsg = 'Failed to save basket.';
      if (typeof data === 'string') {
        errorMsg = data;
      } else if (Array.isArray(data)) {
        errorMsg = data.join(' | ');
      } else if (data?.detail) {
        errorMsg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      } else if (typeof data === 'object' && data !== null) {
        errorMsg = Object.entries(data)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`)
          .join(' | ');
      }
      setFeedback({ type: 'error', text: errorMsg });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 6000);
    }
  };

  const handleDeleteCourse = async (basketItemId) => {
    if (!window.confirm("Are you sure you want to remove this course from the college basket?")) {
      return;
    }
    try {
      setSaving(true);
      const res = await hodService.deleteCourseBasketItem(basketItemId);
      const successMsg = res?.detail || 'Course removed from college basket.';
      setFeedback({ type: 'success', text: successMsg });
      await fetchSemesterSubjects();
      await loadSavedStructure();
    } catch (err) {
      const data = err.response?.data;
      let errorMsg = 'Cannot delete course: active dependencies exist.';
      if (typeof data === 'string') {
        errorMsg = data;
      } else if (data?.detail) {
        errorMsg = data.detail;
      } else if (typeof data === 'object') {
        errorMsg = Object.entries(data)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`)
          .join(' | ');
      }
      setFeedback({ type: 'error', text: errorMsg });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 6000);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-16 animate-fadeIn font-sans">
      
      {/* Top Header & Academic Year Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Curriculum Planning
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            College Basket
          </h2>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>2026–27</span>
          </div>
          <button className="p-2 bg-white border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 shadow-2xs">
            <Bell className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`p-3.5 rounded-2xl text-xs font-bold transition-all ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {/* Subheader Context Card (Matches Screenshots)[cite: 1, 2] */}
      <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Build a semester subject basket</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose an academic context, then configure curriculum subjects.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-slate-400 font-medium">
              ● {activeBasketId ? 'Connected to PostgreSQL' : 'Draft in progress'}
            </span>
            <button
              type="button"
              onClick={handleOpenAddCourse}
              className="flex items-center gap-2 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" /> Save basket
            </button>
          </div>
        </div>

        {/* Complete Academic Context Selectors: Department, Year of Study, Semester, Batch, Scheme */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-50 items-center">
          {/* Read-Only Department */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Department</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{departmentInfo.name} ({departmentInfo.code})</span>
            </div>
          </div>

          {/* Year of Study Display / Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Year of Study</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <span className="w-2 h-2 rounded-full bg-teal-600"></span>
              <span className="font-bold text-slate-900">{selectedYearOfStudy}</span>
            </div>
          </div>

          {/* Semester Selector[cite: 1, 4] */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Semester</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSemester}
                onChange={(e) => {
                  const newSem = parseInt(e.target.value, 10);
                  setSelectedSemester(newSem);
                  setSelectedYearOfStudy(getYearNameForSemester(newSem));
                }}
                className="bg-transparent w-full outline-none cursor-pointer"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                  <option key={`sem-opt-${s}`} value={s}>Semester {s}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Curriculum Scheme Selector[cite: 1, 4] */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Curriculum scheme</label>
            <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <select
                value={selectedScheme}
                onChange={(e) => setSelectedScheme(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer"
              >
                {savedStructure.curriculum_schemes.length > 0 ? (
                  savedStructure.curriculum_schemes.map(sch => (
                    <option key={`scheme-opt-${sch}`} value={sch}>{sch}</option>
                  ))
                ) : (
                  <>
                    <option value="2025 scheme">2025 scheme</option>
                    <option value="2024 scheme">2024 scheme</option>
                    <option value="FYUGP 2026">FYUGP 2026 scheme</option>
                  </>
                )}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SCREEN A: COLLEGE BASKET OVERVIEW (Matches image_7eb2c5.png)[cite: 1]     */}
      {/* ========================================================================= */}
      {viewMode === 'OVERVIEW' && (
        <div className="space-y-6">
          <div className="flex flex-col lg:flex-row gap-5 items-start">
            <div className="flex-1 w-full bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900">
                      Semester {selectedSemester} basket
                    </h4>
                    <p className="text-xs text-slate-400">
                      {departmentInfo.code} · {selectedScheme} · <span className="font-bold text-slate-700">{selectedYearOfStudy}</span> · Batch: {selectedBatch}
                    </p>
                  </div>
                </div>
                <span className="px-3 py-1 bg-teal-50 text-teal-800 rounded-full text-xs font-bold border border-teal-200/60">
                  ● {basketSubjects.length} subjects
                </span>
              </div>

              {/* Metrics */}
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-100">
                  <span className="text-2xl sm:text-3xl font-black text-slate-900">{basketSubjects.length}</span>
                  <p className="text-[11px] font-medium text-slate-400 mt-0.5">Subjects</p>
                </div>
                <div className="bg-teal-50/40 rounded-2xl p-4 border border-teal-100">
                  <span className="text-2xl sm:text-3xl font-black text-teal-900">{totalCredits}</span>
                  <p className="text-[11px] font-medium text-teal-700 mt-0.5">Credits</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-100">
                  <span className="text-2xl sm:text-3xl font-black text-slate-900">{totalCredits}</span>
                  <p className="text-[11px] font-medium text-slate-400 mt-0.5">Hours / wk</p>
                </div>
              </div>

              {/* Subjects List */}
              <div className="space-y-2.5">
                {loading ? (
                  <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                    <span>Loading database records...</span>
                  </div>
                ) : basketSubjects.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 space-y-1">
                    <Layers className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-xs font-bold">No Courses in Basket</p>
                    <p className="text-[10px]">Click "ADD COURSE" to add curriculum subjects.</p>
                  </div>
                ) : (
                  basketSubjects.map((sub, idx) => (
                    <div 
                      key={sub.basket_item_id ? `basket-item-${sub.basket_item_id}` : `sub-${sub.code || idx}-${idx}`}
                      className="flex items-center justify-between p-3.5 bg-slate-50/80 hover:bg-slate-100/70 border border-slate-100 rounded-2xl transition"
                    >
                      <div className="flex items-center gap-3 min-w-0 pr-2">
                        <div className="w-6 h-6 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                        <div className="min-w-0">
                          <h5 className="text-xs font-bold text-slate-900 truncate">{sub.name}</h5>
                          <p className="text-[10px] text-slate-400 font-medium">
                            {sub.code} · {sub.credits} credits · <span className="text-teal-700 font-semibold">{sub.subject_type}</span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenEditCourse(sub)}
                          className="p-1.5 text-slate-400 hover:text-teal-700 hover:bg-white rounded-lg transition cursor-pointer"
                          title="Edit course"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCourse(sub.basket_item_id || sub.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-white rounded-lg transition cursor-pointer"
                          title="Remove course"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right Action Column[cite: 1] */}
            <div className="w-full lg:w-56 space-y-3 shrink-0">
              <button
                type="button"
                onClick={handleOpenAddCourse}
                className="w-full py-4 bg-[#093c37] hover:bg-[#072c28] text-white rounded-2xl text-xs font-black uppercase tracking-wider transition shadow-sm text-center block cursor-pointer"
              >
                ADD COURSE
              </button>

              <button
                type="button"
                onClick={() => handleOpenEditCourse(basketSubjects[0])}
                disabled={basketSubjects.length === 0}
                className="w-full py-4 bg-[#093c37] hover:bg-[#072c28] text-white rounded-2xl text-xs font-black uppercase tracking-wider transition shadow-sm text-center block cursor-pointer disabled:opacity-40"
              >
                EDIT COURSE
              </button>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* ALL SAVED COLLEGE BASKETS CATALOGUE TABLE                                 */}
          {/* ========================================================================= */}
          <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h4 className="text-sm font-black text-slate-900">Saved College Baskets</h4>
                <p className="text-xs text-slate-400">
                  Overview of all configured baskets in {departmentInfo.name}.
                </p>
              </div>

              {/* Filters */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
                  <Search className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search baskets..."
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    className="bg-transparent outline-none w-28 sm:w-36 text-xs"
                  />
                </div>

                <select
                  value={filterYear}
                  onChange={(e) => setFilterYear(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="ALL">All Years</option>
                  <option value="1">Year 1</option>
                  <option value="2">Year 2</option>
                  <option value="3">Year 3</option>
                  <option value="4">Year 4</option>
                </select>

                <select
                  value={filterBatch}
                  onChange={(e) => setFilterBatch(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="ALL">All Batches</option>
                  {savedStructure.admission_batches.map(b => (
                    <option key={`batch-filter-${b}`} value={b}>{b}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[700px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2.5 px-3">YEAR OF STUDY</th>
                    <th className="py-2.5 px-3">SEMESTER</th>
                    <th className="py-2.5 px-3">ADMISSION BATCH</th>
                    <th className="py-2.5 px-3">CURRICULUM SCHEME</th>
                    <th className="py-2.5 px-3">SUBJECTS</th>
                    <th className="py-2.5 px-3">CREDITS</th>
                    <th className="py-2.5 px-3 text-right">ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredBaskets.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No saved baskets matching the selected criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredBaskets.map((b) => {
                      const isCurrentlyActive = b.id === activeBasketId;
                      return (
                        <tr 
                          key={`basket-row-${b.id}`} 
                          className={`hover:bg-slate-50/70 transition ${isCurrentlyActive ? 'bg-teal-50/40 font-semibold' : ''}`}
                        >
                          <td className="py-3 px-3">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-800">
                              Year {b.year_of_study || 1}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900">
                            Semester {b.semester_number}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-700">
                            {b.admission_batch || b.academic_year_name || '—'}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            {b.curriculum_scheme || '2025 scheme'}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900">
                            {b.items_count || 0} subjects
                          </td>
                          <td className="py-3 px-3 font-bold text-teal-800">
                            {b.total_credits || 0}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleSelectBasketFromList(b)}
                              className="inline-flex items-center gap-1 px-3 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-bold transition shadow-2xs cursor-pointer"
                            >
                              <Eye className="w-3 h-3 text-teal-700" /> View / Edit
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SCREEN B: ADD COURSE FORM & MULTI-SUBJECT DRAFT LIST (image_7eb2e3.png)[cite: 3] */}
      {/* ========================================================================= */}
      {(viewMode === 'ADD_COURSE' || viewMode === 'EDIT_COURSE') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          
          {/* Left Column: Form[cite: 3] */}
          <div className="lg:col-span-7 bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  {viewMode === 'EDIT_COURSE' ? 'Edit Semester Subject Basket' : 'Add Semester Subject'}
                </h3>
                <p className="text-xs text-teal-700 font-semibold mt-0.5">
                  Suggested form fields for the HOD dashboard
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewMode('OVERVIEW')}
                className="text-xs font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            {/* Existing Basket Conflict Detection */}
            {existingBasketNotice && viewMode === 'ADD_COURSE' && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center justify-between">
                <span>A basket already exists for this context ({existingBasketNotice.count} subjects).</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftSubjects(
                      existingBasketNotice.items.map((s, idx) => ({
                        draft_id: `persisted_${s.id || idx}`,
                        code: s.code || s.subject_code,
                        name: s.name || s.subject_name,
                        subject_type: s.subject_type || s.paper_type || 'Core',
                        credits: s.credits || 4
                      }))
                    );
                    setExistingBasketNotice(null);
                  }}
                  className="font-bold underline text-teal-800 ml-2 cursor-pointer"
                >
                  Load existing subjects
                </button>
              </div>
            )}

            <form onSubmit={handleAddSubjectToDraft} className="space-y-4 text-xs">
              {/* Context Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-slate-100">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Semester *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Semester 3"
                    value={formValues.semester}
                    onChange={(e) => {
                      const val = e.target.value;
                      const digits = val.match(/\d+/);
                      const newYear = digits ? getYearNameForSemester(digits[0]) : formValues.year_of_study;
                      setFormValues(prev => ({ ...prev, semester: val, year_of_study: newYear }));
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Year of Study *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Second Year"
                    value={formValues.year_of_study}
                    onChange={(e) => setFormValues(prev => ({ ...prev, year_of_study: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Admission Batch *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2026-2027"
                    value={formValues.admission_batch}
                    onChange={(e) => setFormValues(prev => ({ ...prev, admission_batch: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Curriculum Scheme *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 2025 scheme"
                    value={formValues.curriculum_scheme}
                    onChange={(e) => setFormValues(prev => ({ ...prev, curriculum_scheme: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                  />
                </div>
              </div>

              {/* Subject Fields */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Subject type</label>
                <input
                  type="text"
                  required
                  placeholder="Core, Elective, Practical, etc."
                  value={formValues.subject_type}
                  onChange={(e) => setFormValues(prev => ({ ...prev, subject_type: e.target.value }))}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Subject name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Python Programming"
                  value={formValues.name}
                  onChange={(e) => setFormValues(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium text-slate-800 focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Subject / Course code *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. BCA201"
                    value={formValues.code}
                    onChange={(e) => setFormValues(prev => ({ ...prev, code: e.target.value.toUpperCase() }))}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-mono font-bold uppercase focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Credits *</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    required
                    placeholder="4"
                    value={formValues.credits}
                    onChange={(e) => setFormValues(prev => ({ ...prev, credits: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-bold focus:border-teal-700"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3.5 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer mt-4"
              >
                <Plus className="w-4 h-4 stroke-[3]" />
                {editingDraftId ? 'Update Subject in Draft' : '+ Add Subject to Draft Basket'}
              </button>
            </form>
          </div>

          {/* Right Column: Live Draft Preview Card[cite: 3] */}
          <div className="lg:col-span-5 bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    {formValues.semester || `Semester ${selectedSemester}`} basket
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    {departmentInfo.code} · {formValues.curriculum_scheme || selectedScheme}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-0.5 bg-teal-50 text-teal-800 rounded-full text-[10px] font-bold border border-teal-200/60">
                ● {draftSubjects.length} in draft
              </span>
            </div>

            {/* Dynamic Metrics */}
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-slate-50 rounded-xl p-3 text-center">
                <span className="text-xl font-black text-slate-900">{draftSubjects.length}</span>
                <p className="text-[10px] text-slate-400">Subjects</p>
              </div>
              <div className="bg-teal-50/50 rounded-xl p-3 text-center">
                <span className="text-xl font-black text-teal-900">{draftTotalCredits}</span>
                <p className="text-[10px] text-teal-700">Credits</p>
              </div>
              <div className="bg-slate-50 rounded-xl p-3 text-center">
                <span className="text-xl font-black text-slate-900">{draftTotalCredits}</span>
                <p className="text-[10px] text-slate-400">Hours / wk</p>
              </div>
            </div>

            {/* Live Draft Items */}
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {draftSubjects.length === 0 ? (
                <div className="py-8 text-center text-slate-400 space-y-1">
                  <Layers className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs font-semibold">No subjects added to draft yet</p>
                  <p className="text-[10px]">Fill the form on the left and click "+ Add Subject to Draft Basket".</p>
                </div>
              ) : (
                draftSubjects.map(sub => (
                  <div key={sub.draft_id} className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl text-xs">
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <Check className="w-3.5 h-3.5 text-teal-700 shrink-0 stroke-[3]" />
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 truncate">{sub.name}</p>
                        <p className="text-[10px] text-slate-400">{sub.code} · {sub.credits} credits · {sub.subject_type}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditDraftSubject(sub)}
                        className="p-1 text-slate-400 hover:text-teal-700 rounded-md transition cursor-pointer"
                        title="Edit draft subject"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button 
                        type="button"
                        onClick={() => handleRemoveDraftSubject(sub.draft_id)}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded-md transition cursor-pointer"
                        title="Remove from draft"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Preview Footer Actions[cite: 3] */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                <span>Selected subjects</span>
                <span>{draftSubjects.length} subjects in basket</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftSubjects([]);
                    setEditingDraftId(null);
                  }}
                  disabled={draftSubjects.length === 0}
                  className="flex-1 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/60 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
                <button
                  type="button"
                  onClick={handleSaveCollegeBasket}
                  disabled={saving || draftSubjects.length === 0}
                  className="flex-2 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShoppingBag className="w-3.5 h-3.5" />}
                  Save college basket
                </button>
              </div>
              <p className="text-[10px] text-slate-400 text-center leading-relaxed">
                Saving makes this basket available for timetable and faculty allocation.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SCREEN C: SUCCESSFUL SAVE & SAVED BASKET OVERVIEW (image_7eb2df.png) */}
      {/* ========================================================================= */}
      {viewMode === 'SAVED_OVERVIEW' && (
        <div className="space-y-5 animate-fadeIn">
          {/* Green Success Banner[cite: 2] */}
          <div className="flex items-center justify-between p-4 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl text-emerald-900">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 stroke-[2.2]" />
              </div>
              <div>
                <h4 className="text-xs font-bold">Semester {selectedSemester} basket saved successfully</h4>
                <p className="text-[11px] text-emerald-700">
                  Your saved subjects are now available for faculty allocation and timetable planning.
                </p>
              </div>
            </div>
            <span className="text-[10px] text-emerald-600 font-medium shrink-0">Saved just now</span>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-black text-slate-900">Semester {selectedSemester} basket overview</h3>
              <p className="text-xs text-slate-400 mt-0.5">Review your saved basket, then continue with semester planning.</p>
            </div>
            <button
              onClick={() => handleOpenEditCourse(null)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-400" /> Edit basket
            </button>
          </div>

          {/* Context Card[cite: 2] */}
          <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                  <Building className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-black text-slate-900 truncate">{departmentInfo.name}</h4>
                  <p className="text-xs text-slate-400 truncate">
                    Semester {selectedSemester} · {selectedScheme} · <span className="font-bold text-slate-700">{selectedYearOfStudy}</span> · Batch: {selectedBatch}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 bg-emerald-50 text-emerald-700 rounded-full text-xs font-bold border border-emerald-200/60 flex items-center gap-1 shrink-0">
                <Check className="w-3.5 h-3.5 stroke-[3]" /> Saved
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-100">
                <span className="text-2xl sm:text-3xl font-black text-slate-900">{basketSubjects.length}</span> <span className="text-xs font-bold text-slate-400">Subjects</span>
                <p className="text-[11px] text-slate-400 mt-0.5">{basketSubjects.length} configured subjects</p>
              </div>
              <div className="bg-teal-50/40 rounded-2xl p-4 border border-teal-100">
                <span className="text-2xl sm:text-3xl font-black text-teal-900">{totalCredits}</span> <span className="text-xs font-bold text-teal-700">Total credits</span>
                <p className="text-[11px] text-teal-600 mt-0.5">Total academic credits for this basket</p>
              </div>
              <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-100">
                <span className="text-2xl sm:text-3xl font-black text-slate-900">{totalCredits}</span> <span className="text-xs font-bold text-slate-400">Hours / wk</span>
                <p className="text-[11px] text-slate-400 mt-0.5">Weekly teaching load</p>
              </div>
            </div>
          </div>

          {/* Persisted Subjects Table[cite: 2] */}
          <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Subjects in your basket</h4>
                <p className="text-xs text-slate-400 mt-0.5">All subjects are saved in PostgreSQL. Faculty allocation is the next step.</p>
              </div>
              <span className="text-xs font-bold text-slate-500">{basketSubjects.length} subjects</span>
            </div>

            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[600px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2.5 px-2">COURSE CODE</th>
                    <th className="py-2.5 px-2">COURSE NAME</th>
                    <th className="py-2.5 px-2">TYPE</th>
                    <th className="py-2.5 px-2">CREDITS</th>
                    <th className="py-2.5 px-2 text-right">BASKET STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {basketSubjects.map((sub, idx) => (
                    <tr 
                      key={sub.basket_item_id ? `table-item-${sub.basket_item_id}` : `tr-${sub.code || idx}-${idx}`} 
                      className="hover:bg-slate-50/60 transition"
                    >
                      <td className="py-3 px-2 font-mono font-bold text-slate-800">{sub.code}</td>
                      <td className="py-3 px-2 font-bold text-slate-900">{sub.name}</td>
                      <td className="py-3 px-2">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">
                          {sub.subject_type || 'Core'}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-slate-600 font-bold">{sub.credits}</td>
                      <td className="py-3 px-2 text-right">
                        <span className="text-teal-700 font-bold">Saved</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs font-bold text-slate-600">
              <span>Semester {selectedSemester} total · {basketSubjects.length} subjects</span>
              <span>{totalCredits} credits · {totalCredits} hours / wk</span>
            </div>
          </div>

          {/* Continue Planning Cards[cite: 2] */}
          <div className="space-y-3">
            <h4 className="text-sm font-black text-slate-900">Continue semester planning</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200/60">
                      NEXT STEP
                    </span>
                  </div>
                  <h5 className="font-bold text-slate-900 text-sm">Faculty allocation</h5>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Assign faculty to the {basketSubjects.length} saved subjects and review their teaching workload.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/hod/faculty/subject-allocation')}
                  className="w-full py-2.5 px-4 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" /> Continue to faculty allocation
                </button>
              </div>

              <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="w-10 h-10 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                      PLAN AHEAD
                    </span>
                  </div>
                  <h5 className="font-bold text-slate-900 text-sm">Timetable planning</h5>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Use this basket to plan weekly sessions. Allocate faculty first for a complete timetable.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/hod/timetable')}
                  className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Calendar className="w-3.5 h-3.5" /> Plan timetable
                </button>
              </div>
            </div>
          </div>

        </div>
      )}

    </div>
  );
}