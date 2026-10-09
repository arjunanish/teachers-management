import { useCallback, useEffect, useMemo, useState } from 'react';
import { 
  AlertCircle, 
  BookOpen, 
  CheckCircle2, 
  ChevronRight, 
  Layers, 
  Loader2, 
  Plus, 
  RefreshCw, 
  Trash2, 
  Users, 
  X 
} from 'lucide-react';
import { hodService } from '../../api/hodService';

const asLocalDateTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

export default function HodCollegeBasket() {
  // Master Data
  const [classes, setClasses] = useState([]);
  const [courses, setCourses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [items, setItems] = useState([]);

  // Active Cohort & Basket Selection
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [activeBasketId, setActiveBasketId] = useState('');

  // Basket Form Modal State
  const [showBasketModal, setShowBasketModal] = useState(false);
  const [basketName, setBasketName] = useState('');
  const [formSemester, setFormSemester] = useState('1');
  const [registrationStart, setRegistrationStart] = useState('');
  const [registrationEnd, setRegistrationEnd] = useState('');
  const [editingBasketId, setEditingBasketId] = useState(null);

  // Paper Form State
  const [paperSubjectId, setPaperSubjectId] = useState('');
  const [paperType, setPaperType] = useState('MINOR');

  // Registration View State
  const [registrations, setRegistrations] = useState({});

  // Loading & Feedback
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedClass = classes.find((cls) => String(cls.id) === selectedClassId);
  const selectedCourse = courses.find((course) => String(course.id) === String(selectedClass?.course));

  // Eligible semesters under current curriculum rules (Year 1: Sem 1, 2 | Year 2: Sem 3)
  const availableSemesters = useMemo(() => {
    if (!selectedClass) return [1, 2, 3];
    const yr = Number(selectedClass.year_number);
    if (yr === 1) return [1, 2];
    if (yr === 2) return [3];
    return [];
  }, [selectedClass]);

  // Filtered baskets for the selected class and optional semester filter
  const cohortBaskets = useMemo(() => {
    return baskets.filter((b) => {
      const matchClass = String(b.academic_class) === String(selectedClassId);
      const matchSem = selectedSemester ? String(b.semester_number) === String(selectedSemester) : true;
      return matchClass && matchSem;
    });
  }, [baskets, selectedClassId, selectedSemester]);

  const activeBasket = baskets.find((b) => String(b.id) === String(activeBasketId));

  // 1. Initial Data Fetch
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [classData, courseData, subjectData, basketData] = await Promise.all([
        hodService.getClasses(),
        hodService.getCourses(),
        hodService.getSubjects(),
        hodService.getCourseBaskets(),
      ]);
      const clsList = Array.isArray(classData) ? classData : classData?.results || [];
      const crsList = Array.isArray(courseData) ? courseData : courseData?.results || [];
      const subList = Array.isArray(subjectData) ? subjectData : subjectData?.results || [];
      const bskList = Array.isArray(basketData) ? basketData : basketData?.results || [];

      setClasses(clsList);
      setCourses(crsList);
      setSubjects(subList);
      setBaskets(bskList);

      if (clsList.length && !selectedClassId) {
        setSelectedClassId(String(clsList[0].id));
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to load Course Basket data.');
    } finally {
      setLoading(false);
    }
  }, [selectedClassId]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // 2. Select first basket of cohort automatically when cohort changes
  useEffect(() => {
    if (cohortBaskets.length > 0) {
      if (!cohortBaskets.some((b) => String(b.id) === String(activeBasketId))) {
        setActiveBasketId(String(cohortBaskets[0].id));
      }
    } else {
      setActiveBasketId('');
      setItems([]);
    }
  }, [cohortBaskets, activeBasketId]);

  // 3. Load Papers when activeBasketId changes
  const loadBasketItems = useCallback(async (basketId) => {
    if (!basketId) {
      setItems([]);
      return;
    }
    try {
      const data = await hodService.getCourseBasketItems({ course_basket: basketId });
      setItems(Array.isArray(data) ? data : data?.results || []);
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to load papers for this basket.');
    }
  }, []);

  useEffect(() => {
    if (activeBasketId) {
      loadBasketItems(activeBasketId);
    } else {
      setItems([]);
    }
    setRegistrations({});
  }, [activeBasketId, loadBasketItems]);

  const refreshBaskets = async () => {
    const basketData = await hodService.getCourseBaskets();
    setBaskets(Array.isArray(basketData) ? basketData : basketData?.results || []);
  };

  // 4. Open Modal for Create or Edit Basket
  const openCreateModal = () => {
    setEditingBasketId(null);
    setBasketName('');
    setFormSemester(availableSemesters[0] ? String(availableSemesters[0]) : '1');
    const now = new Date();
    const inTwoWeeks = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    setRegistrationStart(asLocalDateTime(now));
    setRegistrationEnd(asLocalDateTime(inTwoWeeks));
    setShowBasketModal(true);
  };

  const openEditModal = (basket) => {
    setEditingBasketId(basket.id);
    setBasketName(basket.name || '');
    setFormSemester(String(basket.semester_number));
    setRegistrationStart(asLocalDateTime(basket.registration_start));
    setRegistrationEnd(asLocalDateTime(basket.registration_end));
    setShowBasketModal(true);
  };

  // 5. Save Basket (POST or PATCH)
  const handleSaveBasket = async (e) => {
    e.preventDefault();
    if (!selectedClassId || !basketName.trim() || !formSemester || !registrationStart || !registrationEnd) {
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        name: basketName.trim(),
        academic_class: Number(selectedClassId),
        semester_number: Number(formSemester),
        registration_start: new Date(registrationStart).toISOString(),
        registration_end: new Date(registrationEnd).toISOString(),
        is_active: true,
      };

      if (editingBasketId) {
        await hodService.updateCourseBasket(editingBasketId, payload);
        setNotice(`Basket "${basketName}" updated successfully.`);
      } else {
        const created = await hodService.createCourseBasket(payload);
        setNotice(`Basket "${basketName}" created successfully.`);
        if (created?.id) setActiveBasketId(String(created.id));
      }
      setShowBasketModal(false);
      await refreshBaskets();
    } catch (err) {
      setError(
        err.response?.data?.name?.[0] ||
        err.response?.data?.semester_number?.[0] ||
        err.response?.data?.detail ||
        'Unable to save Course Basket.'
      );
    } finally {
      setSaving(false);
    }
  };

  // 6. Add Paper / Subject to Active Basket
  const handleAddPaper = async (e) => {
    e.preventDefault();
    if (!activeBasketId || !paperSubjectId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await hodService.createCourseBasketItem({
        course_basket: Number(activeBasketId),
        subject: Number(paperSubjectId),
        paper_type: paperType,
        is_active: true,
      });
      setPaperSubjectId('');
      setNotice('Paper added to the basket.');
      await loadBasketItems(activeBasketId);
      await refreshBaskets();
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to add this paper. Ensure it is not already in the basket.');
    } finally {
      setSaving(false);
    }
  };

  // 7. Toggle Item / Paper Active State
  const toggleItemActive = async (item) => {
    setError('');
    try {
      await hodService.updateCourseBasketItem(item.id, { is_active: !item.is_active });
      await loadBasketItems(activeBasketId);
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to update paper status.');
    }
  };

  // 8. Delete Paper from Basket
  const deleteItem = async (itemId) => {
    if (!window.confirm('Remove this paper from the course basket?')) return;
    setError('');
    try {
      await hodService.deactivateCourseBasketItem(itemId);
      await loadBasketItems(activeBasketId);
      await refreshBaskets();
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to remove paper.');
    }
  };

  // 9. View Registered Students for a Paper
  const toggleRegistrations = async (itemId) => {
    if (registrations[itemId]) {
      setRegistrations((prev) => ({ ...prev, [itemId]: null }));
      return;
    }
    try {
      const data = await hodService.getBasketPaperRegistrations(itemId);
      setRegistrations((prev) => ({
        ...prev,
        [itemId]: Array.isArray(data) ? data : data?.results || [],
      }));
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to load registered students.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 p-16 text-sm text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-teal-700" />
        Loading Course Baskets…
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 pb-16 animate-fadeIn">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-teal-700 mb-0.5">
            <BookOpen className="h-4 w-4" />
            <span className="text-[10px] font-bold uppercase tracking-wider">FYUGP CURRICULUM</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
            Course Baskets & Offerings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure dynamic Minor and MDC offerings for Year 1 (Sem 1, 2) and Year 2 (Sem 3).
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={!selectedClass}
          className="inline-flex items-center gap-2 rounded-xl bg-[#128073] hover:bg-[#0d695e] px-4 py-2.5 text-xs font-bold text-white shadow-2xs transition disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Create Course Basket
        </button>
      </div>

      {/* Alerts */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 animate-fadeIn">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 animate-fadeIn">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Cohort Selector & Filter Bar */}
      <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto">
            {classes.map((cls) => {
              const isSelected = String(cls.id) === selectedClassId;
              return (
                <button
                  key={cls.id}
                  onClick={() => {
                    setSelectedClassId(String(cls.id));
                    setSelectedSemester('');
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#128073] text-white shadow-2xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {cls.course_code} · {cls.year_display}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-400">Filter Semester:</span>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-teal-700"
            >
              <option value="">All Semesters</option>
              {availableSemesters.map((sem) => (
                <option key={sem} value={sem}>
                  Semester {sem}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadInitialData}
              title="Refresh"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Baskets & Papers Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Baskets in Cohort (4 cols) */}
        <div className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              Configured Baskets ({cohortBaskets.length})
            </h3>
          </div>

          {cohortBaskets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
              <Layers className="h-6 w-6 mx-auto mb-2 text-slate-300" />
              No baskets created for this cohort yet. Click &quot;Create Course Basket&quot; to configure offerings.
            </div>
          ) : (
            cohortBaskets.map((basket) => {
              const isSelected = String(basket.id) === String(activeBasketId);
              return (
                <div
                  key={basket.id}
                  onClick={() => setActiveBasketId(String(basket.id))}
                  className={`cursor-pointer rounded-2xl border p-4 transition-all ${
                    isSelected
                      ? 'border-teal-700 bg-teal-50/40 shadow-xs'
                      : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-sm text-slate-900">{basket.name}</h4>
                        <span className="rounded-full bg-teal-100/60 px-2 py-0.5 text-[9.5px] font-bold text-teal-800">
                          Sem {basket.semester_number}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {basket.items_count ?? 0} paper{basket.items_count === 1 ? '' : 's'} included
                      </p>
                    </div>
                    <span
                      className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${
                        basket.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {basket.is_active ? 'Active' : 'Closed'}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between text-[10px] text-slate-400 border-t border-slate-100 pt-2.5">
                    <span>
                      Window: {new Date(basket.registration_start).toLocaleDateString()} –{' '}
                      {new Date(basket.registration_end).toLocaleDateString()}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(basket);
                      }}
                      className="font-bold text-teal-700 hover:underline"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Column: Active Basket Papers & Management (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          {activeBasket ? (
            <>
              {/* Active Basket Detail Card */}
              <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{activeBasket.name}</h3>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                        Semester {activeBasket.semester_number}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {activeBasket.academic_class_name} · {activeBasket.course_name}
                    </p>
                  </div>

                  <div className="text-xs text-slate-500 font-mono sm:text-right">
                    <span className="text-[10px] block font-sans text-slate-400">Registration Period</span>
                    {new Date(activeBasket.registration_start).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} –{' '}
                    {new Date(activeBasket.registration_end).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                  </div>
                </div>

                {/* Add Paper Form (Cross-Department Subject Selector) */}
                <form onSubmit={handleAddPaper} className="grid gap-2.5 sm:grid-cols-[1fr_140px_auto]">
                  <select
                    required
                    value={paperSubjectId}
                    onChange={(e) => setPaperSubjectId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-medium text-slate-700 outline-none focus:border-teal-700"
                  >
                    <option value="">Select subject to offer in basket</option>
                    {subjects
                      .filter((s) => s.is_active)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} · {s.name} ({s.department_name || s.course_code})
                        </option>
                      ))}
                  </select>

                  <select
                    value={paperType}
                    onChange={(e) => setPaperType(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-teal-700"
                  >
                    <option value="MINOR">Minor</option>
                    <option value="MDC">MDC</option>
                  </select>

                  <button
                    type="submit"
                    disabled={saving || !activeBasket.is_active}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 transition"
                  >
                    <Plus className="h-4 w-4" /> Add Paper
                  </button>
                </form>
              </div>

              {/* Papers List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                    Papers Offered in this Basket ({items.length})
                  </h4>
                </div>

                {items.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                    No papers currently offered in this basket. Use the form above to add Minor or MDC papers.
                  </div>
                ) : (
                  items.map((item) => (
                    <article
                      key={item.id}
                      className="rounded-2xl border border-slate-100 bg-white p-4 shadow-2xs space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                item.paper_type === 'MINOR'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {item.paper_type}
                            </span>
                            <h5 className="font-bold text-slate-900 text-sm">
                              {item.subject_code} · {item.subject_name}
                            </h5>
                            {!item.is_active && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">
                                DISABLED
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Catalog Department:{' '}
                            <span className="font-semibold text-slate-700">
                              {item.subject_department || 'General'}
                            </span>{' '}
                            · <span className="font-mono font-bold text-teal-800">{item.credits || 4} Credits</span>
                          </p>
                        </div>

                        {/* Real Database-Aggregated Registration Badge & Action Buttons */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleRegistrations(item.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                          >
                            <Users className="h-3.5 w-3.5 text-teal-700" />
                            <span>
                              {item.registered_count} Student{item.registered_count === 1 ? '' : 's'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleItemActive(item)}
                            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
                          >
                            {item.is_active ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteItem(item.id)}
                            className="rounded-xl p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                            title="Remove Paper"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Expandable Registered Student Roster */}
                      {registrations[item.id] && (
                        <div className="border-t border-slate-100 pt-3 animate-fadeIn">
                          <h6 className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                            Registered Students ({registrations[item.id].length})
                          </h6>
                          {registrations[item.id].length === 0 ? (
                            <p className="text-xs text-slate-400 py-1">No students enrolled in this paper yet.</p>
                          ) : (
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {registrations[item.id].map((reg) => (
                                <div
                                  key={reg.id}
                                  className="rounded-xl bg-slate-50 p-2.5 text-xs border border-slate-100"
                                >
                                  <div className="font-bold text-slate-800">
                                    {reg.student_name || reg.student_academic_enrollment}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                                    Roll: {reg.roll_number || '—'} · {reg.register_number || ''}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center text-xs text-slate-400">
              Select or create a Course Basket to manage papers and view student registrations.
            </div>
          )}
        </div>
      </div>

      {/* =================================================================== */}
      {/* BASKET CONFIGURATION MODAL (Dynamic Name + Window Dates)            */}
      {/* =================================================================== */}
      {showBasketModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-slate-100 animate-fadeIn">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingBasketId ? 'Edit Course Basket' : 'New Course Basket'}
                </h3>
                <p className="text-[10.5px] text-slate-400">
                  Configure offering name and registration window for {selectedClass?.course_code} ({selectedClass?.year_display})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBasketModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBasket} className="space-y-3 text-xs">
              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                  Basket Name (e.g., Minor 1, Minor 2, MDC, Elective Basket)
                </label>
                <input
                  type="text"
                  required
                  placeholder="Enter custom basket name"
                  value={basketName}
                  onChange={(e) => setBasketName(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 text-xs font-semibold"
                />
              </div>

              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                  Offering Semester
                </label>
                <select
                  value={formSemester}
                  onChange={(e) => setFormSemester(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 text-xs font-semibold"
                >
                  {availableSemesters.map((s) => (
                    <option key={s} value={s}>
                      Semester {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                    Registration Opens
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={registrationStart}
                    onChange={(e) => setRegistrationStart(e.target.value)}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                    Registration Closes
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={registrationEnd}
                    onChange={(e) => setRegistrationEnd(e.target.value)}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 text-[11px]"
                  />
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBasketModal(false)}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 bg-[#128073] hover:bg-[#0d695e] text-white rounded-xl font-bold shadow-2xs transition disabled:opacity-50"
                >
                  {saving ? 'Saving…' : editingBasketId ? 'Update Basket' : 'Create Basket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}