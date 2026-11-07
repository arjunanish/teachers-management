import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Layers,
  Loader2,
  BookOpen,
  Calendar,
  Building,
  X,
  ArrowRight,
  ArrowLeftRight,
  AlertCircle,
  Save,
  Search,
  RefreshCw,
  Sliders,
  CheckCircle2,
  Info
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';

export default function HodCourseBasket() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '' });
  const [allCollegeBaskets, setAllCollegeBaskets] = useState([]);
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: []
  });

  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedScheme, setSelectedScheme] = useState('');
  const [currentBasketId, setCurrentBasketId] = useState(null);

  // Dynamic Subject Limit (Defaulting to 4 for Sem 1-3, 6 for Sem 4+)
  const [targetOfferCount, setTargetOfferCount] = useState(4);

  const [poolSubjects, setPoolSubjects] = useState([]);
  const [selectedCourseMap, setSelectedCourseMap] = useState({});
  const [swapTargetId, setSwapTargetId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Canonical paper type options matching FYUGP and backend Django models
  const PAPER_TYPES = [
    { value: 'CORE', label: 'Core / Major (Own Dept)' },
    { value: 'MINOR 1', label: 'Minor 1 (Dept Offering)' },
    { value: 'MINOR 2', label: 'Minor 2 (Dept Offering)' },
    { value: 'MDC', label: 'MDC (Multidisciplinary)' },
    { value: 'ELECTIVE', label: 'Department Elective' },
    { value: 'DSE', label: 'DSE (Discipline Specific)' },
    { value: 'SEC', label: 'SEC (Skill Enhancement)' },
    { value: 'VAC', label: 'VAC (Value Added)' },
    { value: 'AEC', label: 'AEC / English' },
    { value: 'LANGUAGE', label: 'Language / Second Language' },
    { value: 'PRACTICAL', label: 'Practical / Lab' }
  ];

  // Maps backend input strings into exact canonical frontend dropdown values
  const matchCanonicalType = (val) => {
    if (!val) return 'CORE';
    const s = String(val).trim().toUpperCase();
    if (s.includes('DSE')) return 'DSE';
    if (s.includes('SEC')) return 'SEC';
    if (s.includes('VAC')) return 'VAC';
    if (s.includes('MDC')) return 'MDC';
    if (s.includes('AEC')) return 'AEC';
    if (s.includes('LANG')) return 'LANGUAGE';
    if (s.includes('MINOR 1') || s === 'M1') return 'MINOR 1';
    if (s.includes('MINOR 2') || s === 'M2') return 'MINOR 2';
    if (s.includes('ELEC')) return 'ELECTIVE';
    if (s.includes('PRAC') || s.includes('LAB')) return 'PRACTICAL';
    return 'CORE';
  };

  const isLanguageDepartment = useMemo(() => {
    const code = (departmentInfo.code || '').toUpperCase();
    const name = (departmentInfo.name || '').toUpperCase();
    return code === 'LANG' || name.includes('LANGUAGE') || name.includes('ENGLISH');
  }, [departmentInfo]);

  // Adjust default target count dynamically when semester changes
  useEffect(() => {
    const semNum = Number(selectedSemester);
    if (semNum) {
      if (semNum >= 4) {
        setTargetOfferCount(6);
      } else {
        setTargetOfferCount(4);
      }
    }
  }, [selectedSemester]);

  const loadStructure = useCallback(async () => {
    try {
      setLoading(true);
      const [structRes, basketsList] = await Promise.all([
        hodService.getSavedStructure().catch(() => null),
        hodService.getCourseBaskets().catch(() => [])
      ]);

      setAllCollegeBaskets(basketsList || []);

      if (structRes && structRes.department) {
        setDepartmentInfo(structRes.department);
        const batches = structRes.admission_batches || [];
        const schemes = structRes.curriculum_schemes || [];

        setSavedStructure({
          admission_batches: batches,
          years_of_study: structRes.years_of_study || [],
          semesters: structRes.semesters || [],
          curriculum_schemes: schemes
        });

        if (batches.length > 0 && !selectedBatch) {
          setSelectedBatch(batches[0]);
        }
        if (schemes.length > 0 && !selectedScheme) {
          setSelectedScheme(schemes[0]);
        }
      }
    } catch (err) {
      console.error('Failed to load academic structure:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedBatch, selectedScheme]);

  useEffect(() => {
    loadStructure();
  }, [loadStructure]);

  const availableSemestersForBatch = useMemo(() => {
    if (!selectedBatch || allCollegeBaskets.length === 0) return [];
    
    const semSet = new Set();
    allCollegeBaskets.forEach(b => {
      const bBatch = b.admission_batch || b.academic_year_name;
      if (bBatch === selectedBatch && b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });

    return Array.from(semSet).sort((a, b) => a - b);
  }, [selectedBatch, allCollegeBaskets]);

  useEffect(() => {
    if (availableSemestersForBatch.length > 0) {
      if (!selectedSemester || !availableSemestersForBatch.includes(Number(selectedSemester))) {
        setSelectedSemester(availableSemestersForBatch[0]);
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemestersForBatch, selectedSemester]);

  const fetchPoolSubjects = useCallback(async () => {
    if (!selectedBatch || !selectedSemester) {
      setPoolSubjects([]);
      setSelectedCourseMap({});
      setCurrentBasketId(null);
      return;
    }

    try {
      setLoading(true);
      setFeedback(null);
      setSwapTargetId(null);

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme
      });

      if (res && (res.subjects || res.items)) {
        setCurrentBasketId(res.id || null);
        
        const semNum = Number(selectedSemester);
        if (semNum <= 3) {
          // Junior semesters: Default to 4 unless explicitly configured
          const req = Number(res.required_courses_count);
          setTargetOfferCount(req > 0 && req <= 5 ? req : 4);
        } else if (res.required_courses_count && Number(res.required_courses_count) > 0) {
          setTargetOfferCount(Number(res.required_courses_count));
        }

        const rawItems = res.subjects || res.items || [];
        
        const mapped = rawItems.map(it => {
          const canonical = matchCanonicalType(it.paper_type || it.subject_type);
          return {
            id: it.id,
            basket_item_id: String(it.basket_item_id || it.id),
            code: it.code || it.subject_code,
            name: it.name || it.subject_name,
            credits: it.credits || 4,
            paper_type: canonical,
            is_active: Boolean(it.is_active)
          };
        });

        setPoolSubjects(mapped);

        // Populate active cohort package strictly from persisted database records
        const activeItems = mapped.filter(item => item.is_active);
        const restoredSelection = {};

        activeItems.forEach(s => {
          restoredSelection[s.basket_item_id] = {
            paper_type: s.paper_type,
            subject_id: s.id,
            code: s.code,
            name: s.name,
            credits: s.credits
          };
        });

        setSelectedCourseMap(restoredSelection);
      } else {
        setPoolSubjects([]);
        setSelectedCourseMap({});
        setCurrentBasketId(null);
      }
    } catch (err) {
      console.error('Failed to fetch subjects pool:', err);
      setPoolSubjects([]);
      setSelectedCourseMap({});
      setCurrentBasketId(null);
    } finally {
      setLoading(false);
    }
  }, [selectedBatch, selectedSemester, selectedScheme]);

  useEffect(() => {
    fetchPoolSubjects();
  }, [fetchPoolSubjects]);

  const selectedCount = Object.keys(selectedCourseMap).length;
  const isFull = selectedCount === targetOfferCount;

  const handleToggleSelectCourse = (course) => {
    const id = course.basket_item_id;

    if (swapTargetId) {
      handleCompleteSwap(course);
      return;
    }

    setSelectedCourseMap(prev => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        if (Object.keys(next).length >= targetOfferCount) {
          alert(`You have set this basket target to ${targetOfferCount} subjects. Change the 'Target Subject Offer' dropdown if you wish to offer more courses, or use 'Swap'.`);
          return prev;
        }

        next[id] = {
          paper_type: course.paper_type || 'CORE',
          subject_id: course.id,
          code: course.code,
          name: course.name,
          credits: course.credits
        };
      }
      return next;
    });
  };

  const handlePaperTypeChange = (basketItemId, newType) => {
    const cleanType = matchCanonicalType(newType);

    setSelectedCourseMap(prev => {
      if (!prev[basketItemId]) return prev;
      return {
        ...prev,
        [basketItemId]: {
          ...prev[basketItemId],
          paper_type: cleanType
        }
      };
    });

    // Synchronize the master pool badge in real-time
    setPoolSubjects(prev =>
      prev.map(p => p.basket_item_id === basketItemId ? { ...p, paper_type: cleanType } : p)
    );
  };

  const handleInitiateSwap = (targetBasketItemId) => {
    setSwapTargetId(targetBasketItemId);
  };

  const handleCompleteSwap = (candidateCourse) => {
    if (!swapTargetId) return;

    setSelectedCourseMap(prev => {
      const next = { ...prev };
      const preservedType = next[swapTargetId]?.paper_type || candidateCourse.paper_type || 'CORE';
      delete next[swapTargetId];

      next[candidateCourse.basket_item_id] = {
        paper_type: preservedType,
        subject_id: candidateCourse.id,
        code: candidateCourse.code,
        name: candidateCourse.name,
        credits: candidateCourse.credits
      };
      return next;
    });

    setSwapTargetId(null);
    setFeedback({
      type: 'success',
      text: `Swapped with ${candidateCourse.code} · ${candidateCourse.name}.`
    });
    setTimeout(() => setFeedback(null), 3000);
  };

  const filteredPool = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return poolSubjects;
    return poolSubjects.filter(s =>
      s.code?.toLowerCase().includes(q) ||
      s.name?.toLowerCase().includes(q)
    );
  }, [poolSubjects, searchQuery]);

  const selectedTotalCredits = useMemo(() => {
    return Object.keys(selectedCourseMap).reduce((sum, id) => {
      const c = poolSubjects.find(s => s.basket_item_id === id);
      return sum + (parseInt(c?.credits, 10) || 4);
    }, 0);
  }, [selectedCourseMap, poolSubjects]);

  const handleSaveCourseBasket = async () => {
    if (selectedCount === 0) {
      alert("Please select at least one course for this cohort package.");
      return;
    }

    if (selectedCount !== targetOfferCount) {
      alert(`Please select exactly ${targetOfferCount} subjects as per your configured target limit. Currently selected: ${selectedCount}`);
      return;
    }

    try {
      setSaving(true);
      setFeedback(null);

      const allocations = Object.entries(selectedCourseMap).map(([basketItemId, meta]) => ({
        basket_item_id: parseInt(basketItemId, 10),
        paper_type: meta.paper_type
      }));

      let saved = false;

      if (currentBasketId) {
        try {
          await apiClient.post(`/academics/course-baskets/${currentBasketId}/save-cohort-package/`, {
            allocations,
            required_courses_count: targetOfferCount
          });
          saved = true;
        } catch (postErr) {
          if (postErr.response?.status === 404) {
            try {
              await apiClient.post(`academics/course-baskets/${currentBasketId}/save-cohort-package/`, {
                allocations,
                required_courses_count: targetOfferCount
              });
              saved = true;
            } catch (fallbackErr) {
              console.warn("Fallback direct item save triggered:", fallbackErr);
            }
          } else {
            throw postErr;
          }
        }
      }

      if (!saved) {
        for (const item of allocations) {
          await apiClient.patch(`/academics/course-basket-items/${item.basket_item_id}/`, {
            paper_type: item.paper_type,
            is_active: true
          });
        }
      }

      setFeedback({
        type: 'success',
        text: `Active ${targetOfferCount}-subject basket successfully locked and saved for Semester ${selectedSemester} (${selectedBatch}).`
      });

      await fetchPoolSubjects();
    } catch (err) {
      console.error('Failed to save course basket package:', err);
      const detail = err.response?.data?.detail || err.response?.data?.paper_type || err.message;
      setFeedback({
        type: 'error',
        text: 'Failed to save package: ' + (typeof detail === 'object' ? JSON.stringify(detail) : detail)
      });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 5000);
    }
  };

  const getBadgeStyle = (type) => {
    const t = (type || '').toUpperCase();
    if (t === 'DSE') return 'bg-cyan-100 text-cyan-800 border-cyan-200';
    if (t === 'SEC') return 'bg-purple-100 text-purple-800 border-purple-200';
    if (t === 'VAC') return 'bg-pink-100 text-pink-800 border-pink-200';
    if (t === 'ELECTIVE') return 'bg-amber-100 text-amber-800 border-amber-200';
    if (t === 'MDC') return 'bg-orange-100 text-orange-800 border-orange-200';
    if (t.includes('MINOR')) return 'bg-blue-100 text-blue-800 border-blue-200';
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  };

  return (
    <div className="w-full max-w-[1600px] space-y-5 pb-16 animate-fadeIn font-sans">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Curriculum Planning · Tier 2
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Department Basket
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/hod/college-basket')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <span>&larr; Back to College Basket</span>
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

      {/* Cohort & Context Header */}
      <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-bold text-slate-900 uppercase">Department Basket Configuration</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Select Batch &amp; Semester, define your target course count, and tag paper types.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className={`text-xs font-bold px-3 py-1.5 rounded-xl border ${
              isFull ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              Selected: {selectedCount} / {targetOfferCount} {isFull ? '✓ Ready' : ''}
            </span>
            <button
              type="button"
              onClick={handleSaveCourseBasket}
              disabled={saving || !isFull}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer ${
                isFull
                  ? 'bg-[#107b70] hover:bg-[#0d685f] text-white'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save Course Package</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-50 items-center">
          
          {/* Department Display */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Department</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{departmentInfo.name || 'Department'} ({departmentInfo.code || 'BCA'})</span>
            </div>
          </div>

          {/* Admission Batch */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Admission Batch</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {savedStructure.admission_batches.map(b => (
                  <option key={`batch-opt-${b}`} value={b}>{b}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Semester Selector */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Configured Semester</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {availableSemestersForBatch.length > 0 ? (
                  availableSemestersForBatch.map(s => (
                    <option key={`sem-opt-${s}`} value={s}>Semester {s}</option>
                  ))
                ) : (
                  <option value="">No Baskets in this Batch</option>
                )}
              </select>
            </div>
          </div>

          {/* Target Subject Offer (Dynamic 1-10 Limit) */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-teal-800 uppercase tracking-wider flex items-center gap-1">
              <Sliders className="w-3 h-3" /> Target Subject Offer
            </label>
            <div className="flex items-center gap-2 p-2.5 bg-teal-50/60 border border-teal-200 rounded-xl text-xs font-bold text-teal-900">
              <select
                value={targetOfferCount}
                onChange={(e) => setTargetOfferCount(Number(e.target.value))}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                  <option key={`target-count-${n}`} value={n}>
                    {n} Subjects {n === 4 ? '(Sem 1–3 Standard)' : n === 6 ? '(Sem 4+ Standard)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Scheme */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Curriculum Scheme</label>
            <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <select
                value={selectedScheme}
                onChange={(e) => setSelectedScheme(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {savedStructure.curriculum_schemes.map(sch => (
                  <option key={`scheme-opt-${sch}`} value={sch}>{sch}</option>
                ))}
              </select>
            </div>
          </div>

        </div>

        {/* Dynamic Curriculum Structure Advisory Banner */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-start gap-2.5 text-xs text-slate-600">
          <Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold text-slate-900">FYUGP Curriculum Rule: </span>
            {Number(selectedSemester) <= 3 ? (
              <span>
                Students learn 6 subjects, but non-language departments offer <strong>4 subjects</strong> (1 Core + 1 Minor-1 + 1 Minor-2 + 1 MDC). General English &amp; Second Languages are supplied by the Language Department.
              </span>
            ) : (
              <span>
                From Semester 4 onwards, general language papers are dropped. Departments configure the full <strong>6 subjects</strong> internally.
              </span>
            )}
          </div>
        </div>

      </div>

      {/* Swap Mode Indicator */}
      {swapTargetId && (
        <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-2xl flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <ArrowLeftRight className="w-4 h-4 text-indigo-700 animate-pulse" />
            <p className="text-xs font-bold text-indigo-900">
              Swap Mode Active: Click any course from the Syllabus Pool on the right to substitute for this selection.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSwapTargetId(null)}
            className="text-xs font-bold text-indigo-700 hover:text-indigo-950 underline cursor-pointer"
          >
            Cancel Swap
          </button>
        </div>
      )}

      {/* Main Two-Column Workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        
        {/* Left Column: Active Department Offer Package */}
        <div className="lg:col-span-7 bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-black text-slate-900">
                1. Active Offer Package ({selectedCount} of {targetOfferCount} Subjects)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Tag each course category (Core, Minor 1, Minor 2, MDC) for this semester.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-full border border-teal-200">
                {selectedTotalCredits} Total Credits
              </span>
            </div>
          </div>

          {selectedCount === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-2 border border-dashed border-slate-200 rounded-2xl">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">No courses selected</p>
              <p className="text-[11px] text-slate-400">
                Select {targetOfferCount} subjects from the Syllabus Pool on the right to construct this semester&apos;s department package.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {Object.entries(selectedCourseMap).map(([basketItemId, meta], idx) => {
                const isSwapTarget = swapTargetId === basketItemId;

                return (
                  <div
                    key={basketItemId}
                    className={`p-3.5 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isSwapTarget
                        ? 'bg-indigo-50 border-indigo-400 shadow-sm'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-6 h-6 rounded-md bg-[#085447] text-white flex items-center justify-center text-xs font-black shrink-0">
                        {idx + 1}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-slate-900 truncate">{meta.name}</h4>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {meta.code} · {meta.credits} Credits
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={meta.paper_type || 'CORE'}
                        onChange={(e) => handlePaperTypeChange(basketItemId, e.target.value)}
                        className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-[#085447] outline-none focus:border-[#085447] cursor-pointer shadow-2xs"
                      >
                        {PAPER_TYPES.map(t => (
                          <option key={t.value} value={t.value}>{t.label}</option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleInitiateSwap(basketItemId)}
                        className={`p-1.5 rounded-lg border text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                          isSwapTarget
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                        title="Swap with another course"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleSelectCourse({ basket_item_id: basketItemId })}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-white rounded-lg transition cursor-pointer"
                        title="Remove course from active package"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
            <span className={`text-xs font-bold ${isFull ? 'text-emerald-700' : 'text-amber-700'}`}>
              {isFull ? `Package Complete (${targetOfferCount} of ${targetOfferCount})` : `Select ${targetOfferCount - selectedCount} more subjects`}
            </span>
            <button
              type="button"
              onClick={handleSaveCourseBasket}
              disabled={saving || !isFull}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer ${
                isFull
                  ? 'bg-[#107b70] hover:bg-[#0d685f] text-white'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save Course Package</span>
            </button>
          </div>
        </div>

        {/* Right Column: Master Syllabus Pool */}
        <div className="lg:col-span-5 bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                2. Master Syllabus Pool ({poolSubjects.length} Courses)
              </h3>
              <p className="text-[11px] text-slate-400">
                All syllabus subjects configured in College Basket
              </p>
            </div>
            <button
              type="button"
              onClick={fetchPoolSubjects}
              className="p-1.5 text-slate-400 hover:text-teal-700 rounded-lg hover:bg-slate-50 transition cursor-pointer"
              title="Refresh pool"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search course code or title..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium"
            />
          </div>

          <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {loading ? (
              <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                <span className="text-xs">Loading syllabus pool...</span>
              </div>
            ) : filteredPool.length === 0 ? (
              <div className="py-12 text-center text-slate-400 space-y-2 border border-dashed border-slate-200 rounded-2xl">
                <AlertCircle className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="text-xs font-bold">No subjects found in this batch</p>
                <p className="text-[10px] text-slate-400">
                  Configure syllabus courses for this batch first in College Basket.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/hod/college-basket')}
                  className="text-xs font-bold text-teal-800 underline cursor-pointer"
                >
                  Go to College Basket &rarr;
                </button>
              </div>
            ) : (
              filteredPool.map(course => {
                const isSelected = Boolean(selectedCourseMap[course.basket_item_id]);
                const activePaperType = selectedCourseMap[course.basket_item_id]?.paper_type || course.paper_type || 'CORE';
                const canSelect = isSelected || Boolean(swapTargetId) || !isFull;

                return (
                  <div
                    key={course.basket_item_id}
                    onClick={() => {
                      if (canSelect) {
                        handleToggleSelectCourse(course);
                      }
                    }}
                    className={`p-3 rounded-2xl border transition flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-teal-50/60 border-[#085447] cursor-pointer'
                        : swapTargetId
                          ? 'bg-white border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer'
                          : isFull
                            ? 'bg-slate-50/50 border-slate-200 opacity-50 cursor-not-allowed'
                            : 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold shrink-0 ${
                        isSelected
                          ? 'bg-[#085447] text-white'
                          : 'bg-white border border-slate-300 text-transparent'
                      }`}>
                        ✓
                      </div>
                      <div className="min-w-0">
                        <h5 className="text-xs font-bold text-slate-900 truncate">{course.name}</h5>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {course.code} · {course.credits} Credits
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      {isSelected ? (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getBadgeStyle(activePaperType)}`}>
                          {activePaperType}
                        </span>
                      ) : swapTargetId ? (
                        <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-md">
                          Click to Swap
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                          Available
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

      </div>

      {/* Footer Navigation */}
      <div className="p-6 bg-white rounded-3xl border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="text-sm font-black text-slate-900">Next Step: Faculty Subject Allocation</h4>
          <p className="text-xs text-slate-400 mt-0.5">
            Proceed to assign faculty members to each of the {selectedCount} active courses in this package.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/subject-allocation')}
          className="px-5 py-2.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs"
        >
          <span>Continue to Faculty Allocation</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

    </div>
  );
}