import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Search,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useResolvedReadOnly } from '../../../context/HodStreamContext';

const SUB_NAV_TABS = [
  { label: 'Attendance', path: '/hod/students/attendance' },
  { label: 'Profile', path: '/hod/students/profile' },
  { label: 'Internals', path: '/hod/students/internals' },
  { label: 'Results', path: '/hod/students/results' },
  { label: 'Notes', path: '/hod/students/notes', active: true },
  { label: 'Course Registration', path: '/hod/students/course-registration' },
  { label: 'Disciplinary', path: '/hod/students/disciplinary' },
];

export default function HodStudentNotes({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const isEmbeddedReadOnly = Boolean(isReadOnlyMode && filterContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [classes, setClasses] = useState([]);
  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [uploadedNotes, setUploadedNotes] = useState([]);

  const [selectedClassId, setSelectedClassId] = useState(
    searchParams.get('classId') || (location.state?.classId ? String(location.state.classId) : '')
  );
  const [selectedYear, setSelectedYear] = useState(
    searchParams.get('year') || (location.state?.year ? String(location.state.year) : '')
  );
  const [selectedSemester, setSelectedSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('ALL');
  const [selectedFileTypeFilter, setSelectedFileTypeFilter] = useState('ALL');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState('NEWEST');

  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(false);
  const [error, setError] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 6;

  useEffect(() => {
    let isMounted = true;
    const fetchOptions = async () => {
      try {
        setLoading(true);
        setError('');
        const levelParams = filterContext?.academic_level
          ? { academic_level: filterContext.academic_level }
          : {};
        const data = await hodService.getHodNotesOptions(levelParams);
        if (!isMounted) return;

        const clsList = Array.isArray(data?.classes) ? data.classes : [];
        const yrs = Array.isArray(data?.years) ? data.years : [];
        const sems = Array.isArray(data?.semesters) ? data.semesters : [];
        const subs = Array.isArray(data?.subjects) ? data.subjects : [];

        setClasses(clsList);
        setYears(yrs);
        setSemesters(sems);
        setSubjects(subs);

        if (clsList.length > 0) {
          const ctxYear = filterContext?.year_number ? String(filterContext.year_number) : '';
          const ctxSem = filterContext?.semester ? String(filterContext.semester) : '';
          const initialClass =
            (ctxYear && clsList.find((c) => String(c.year_number) === ctxYear)) ||
            clsList.find((c) => String(c.id) === String(selectedClassId)) ||
            clsList[0];
          setSelectedClassId(String(initialClass.id));
          setSelectedYear(String(initialClass.year_number));
          const clsSems = Array.isArray(initialClass.enabled_semesters)
            ? initialClass.enabled_semesters
            : [];
          if (ctxSem && clsSems.map(String).includes(ctxSem)) {
            setSelectedSemester(ctxSem);
          } else {
            setSelectedSemester((prev) =>
              prev && clsSems.map(String).includes(String(prev))
                ? String(prev)
                : clsSems[0]
                ? String(clsSems[0])
                : ''
            );
          }
        } else {
          setSelectedClassId('');
          setSelectedYear('');
          setSelectedSemester('');
        }
      } catch (err) {
        if (isMounted) {
          setError(err?.response?.data?.detail || 'Failed to load department study materials.');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchOptions();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!filterContext || classes.length === 0) return;
    const ctxYear = filterContext.year_number ? String(filterContext.year_number) : '';
    const ctxSem = filterContext.semester ? String(filterContext.semester) : '';
    const matchedClass =
      (ctxYear && classes.find((c) => String(c.year_number) === ctxYear)) ||
      classes[0] ||
      null;
    if (matchedClass) {
      if (String(matchedClass.id) !== String(selectedClassId)) {
        setSelectedClassId(String(matchedClass.id));
        setSelectedYear(String(matchedClass.year_number));
        setSelectedSubjectFilter('ALL');
      }
      const clsSems = Array.isArray(matchedClass.enabled_semesters)
        ? matchedClass.enabled_semesters.map(String)
        : [];
      if (ctxSem && clsSems.includes(ctxSem) && String(selectedSemester) !== ctxSem) {
        setSelectedSemester(ctxSem);
        setSelectedSubjectFilter('ALL');
      }
    }
  }, [classes, filterContext?.year_number, filterContext?.semester]);

  const currentClass = useMemo(
    () => classes.find((c) => String(c.id) === String(selectedClassId)) || null,
    [classes, selectedClassId]
  );

  const availableClassesForYear = useMemo(() => {
    if (!selectedYear) return classes;
    return classes.filter((c) => String(c.year_number) === String(selectedYear));
  }, [classes, selectedYear]);

  const availableSemesters = useMemo(() => {
    if (currentClass && Array.isArray(currentClass.enabled_semesters)) {
      return currentClass.enabled_semesters;
    }
    if (!selectedYear) return semesters.map((s) => s.semester_number);
    return semesters
      .filter((s) => String(s.year_number) === String(selectedYear))
      .map((s) => s.semester_number);
  }, [currentClass, semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((s) => {
      if (selectedClassId && String(s.academic_class_id) !== String(selectedClassId)) return false;
      if (selectedSemester && String(s.semester_number) !== String(selectedSemester)) return false;
      return true;
    });
  }, [subjects, selectedClassId, selectedSemester]);

  useEffect(() => {
    if (currentClass && selectedSemester) {
      setSearchParams(
        {
          classId: String(currentClass.id),
          year: String(currentClass.year_number),
          semester: String(selectedSemester),
        },
        { replace: true }
      );
    }
  }, [currentClass, selectedSemester, setSearchParams]);

  const loadNotes = useCallback(async () => {
    if (!selectedClassId || !selectedSemester) {
      setUploadedNotes([]);
      return;
    }

    try {
      setNotesLoading(true);
      const params = {
        academic_class_id: selectedClassId,
        semester_number: selectedSemester,
      };
      if (filterContext?.academic_level) {
        params.academic_level = filterContext.academic_level;
      }
      if (selectedSubjectFilter && selectedSubjectFilter !== 'ALL') {
        params.subject_id = selectedSubjectFilter;
      }
      const res = await hodService.getSubjectNotes(params);
      setUploadedNotes(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load study materials.');
      setUploadedNotes([]);
    } finally {
      setNotesLoading(false);
    }
  }, [selectedClassId, selectedSemester, selectedSubjectFilter, filterContext?.academic_level]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  const categories = useMemo(() => {
    return Array.from(new Set(uploadedNotes.map((n) => n.category).filter(Boolean))).sort();
  }, [uploadedNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return uploadedNotes
      .filter((n) => {
        const matchSearch =
          !q ||
          (n.title || '').toLowerCase().includes(q) ||
          (n.module || '').toLowerCase().includes(q) ||
          (n.subject_name || '').toLowerCase().includes(q) ||
          (n.subject_code || '').toLowerCase().includes(q) ||
          (n.uploaded_by_name || '').toLowerCase().includes(q);
        const matchFileType =
          selectedFileTypeFilter === 'ALL' ||
          (n.file_type || '').toUpperCase() === selectedFileTypeFilter.toUpperCase();
        const matchCategory =
          activeCategoryFilter === 'ALL' || n.category === activeCategoryFilter;
        return matchSearch && matchFileType && matchCategory;
      })
      .sort((a, b) => {
        if (sortOrder === 'TITLE') return (a.title || '').localeCompare(b.title || '');
        if (sortOrder === 'SUBJECT') return (a.subject_code || '').localeCompare(b.subject_code || '');
        return 0;
      });
  }, [uploadedNotes, searchQuery, selectedFileTypeFilter, activeCategoryFilter, sortOrder]);

  const totalPages = Math.ceil(filteredNotes.length / pageSize) || 1;
  const paginatedNotes = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredNotes.slice(start, start + pageSize);
  }, [filteredNotes, currentPage, pageSize]);

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (selectedClassId) params.set('classId', String(selectedClassId));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: selectedClassId,
        semester: selectedSemester,
      },
    });
  };

  const getBadgeColor = (type) => {
    switch ((type || '').toUpperCase()) {
      case 'PDF':
        return 'bg-cyan-50 text-cyan-800 border-cyan-200';
      case 'PPTX':
      case 'PPT':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      case 'XLSX':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'DOCX':
      case 'DOC':
        return 'bg-blue-50 text-blue-800 border-blue-200';
      default:
        return 'bg-teal-50 text-teal-800 border-teal-200';
    }
  };

  return (
    <div className={`w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col font-sans text-slate-800 ${isEmbeddedReadOnly ? 'gap-3 pb-4 px-0' : 'gap-4 pb-12 px-3 sm:px-0'}`}>
      {!isEmbeddedReadOnly && (
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate('/hod/students')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        </div>
      )}

      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Department Course Notes
            </h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Read-only department oversight of study materials published by Subject Teachers.
            </p>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = tab.label === 'Notes';
              return (
                <button
                  key={tab.label}
                  onClick={() => {
                    if (tab.label !== 'Notes') navigateWithContext(tab.path);
                  }}
                  className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                    isActive
                      ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-2.5 text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-2xs space-y-3">
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEmbeddedReadOnly ? 'lg:grid-cols-3' : 'lg:grid-cols-6'} gap-2.5`}>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search title, module or faculty"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
            />
          </div>

          {!isEmbeddedReadOnly && (
            <select
              value={selectedYear}
              onChange={(e) => {
                const yr = e.target.value;
                setSelectedYear(yr);
                const firstCls = classes.find((c) => String(c.year_number) === String(yr));
                setSelectedClassId(firstCls ? String(firstCls.id) : '');
                const firstSem = firstCls?.enabled_semesters?.[0];
                setSelectedSemester(firstSem ? String(firstSem) : '');
                setSelectedSubjectFilter('ALL');
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              {years.length === 0 ? (
                <option value="">No Active Years</option>
              ) : (
                years.map((y) => (
                  <option key={y.year_number} value={String(y.year_number)}>
                    {y.label || `Year ${y.year_number}`}
                  </option>
                ))
              )}
            </select>
          )}

          {!isEmbeddedReadOnly && (
            <select
              value={selectedClassId}
              onChange={(e) => {
                const cid = e.target.value;
                setSelectedClassId(cid);
                const cls = classes.find((c) => String(c.id) === String(cid));
                const firstSem = cls?.enabled_semesters?.[0];
                setSelectedSemester(firstSem ? String(firstSem) : '');
                setSelectedSubjectFilter('ALL');
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              {availableClassesForYear.length === 0 ? (
                <option value="">No Active Classes</option>
              ) : (
                availableClassesForYear.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))
              )}
            </select>
          )}

          {!isEmbeddedReadOnly && (
            <select
              value={selectedSemester}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                setSelectedSubjectFilter('ALL');
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer"
            >
              {availableSemesters.length === 0 ? (
                <option value="">No Semesters Enabled</option>
              ) : (
                availableSemesters.map((sNum) => (
                  <option key={sNum} value={String(sNum)}>
                    Semester - {sNum}
                  </option>
                ))
              )}
            </select>
          )}

          <select
            value={selectedSubjectFilter}
            onChange={(e) => {
              setSelectedSubjectFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All Subjects ({availableSubjects.length})</option>
            {availableSubjects.map((s) => (
              <option key={s.subject_id} value={String(s.subject_id)}>
                {s.subject_code} · {s.subject_name}
              </option>
            ))}
          </select>

          <select
            value={selectedFileTypeFilter}
            onChange={(e) => {
              setSelectedFileTypeFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">File type - All</option>
            <option value="PDF">PDF</option>
            <option value="PPTX">PPTX</option>
            <option value="DOCX">DOCX</option>
            <option value="ZIP">ZIP</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setActiveCategoryFilter('ALL');
              setCurrentPage(1);
            }}
            className={`cursor-pointer ${
              activeCategoryFilter === 'ALL'
                ? 'text-teal-800 font-bold underline underline-offset-4'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            All Categories ({uploadedNotes.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setActiveCategoryFilter(cat);
                setCurrentPage(1);
              }}
              className={`cursor-pointer ${
                activeCategoryFilter === cat
                  ? 'text-teal-800 font-bold underline underline-offset-4'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Notes Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Semester {selectedSemester || '—'} Materials
          </h3>

          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 outline-none cursor-pointer"
          >
            <option value="NEWEST">Sort - Newest first</option>
            <option value="TITLE">Sort - Title (A–Z)</option>
            <option value="SUBJECT">Sort - Subject Code</option>
          </select>
        </div>

        {loading || notesLoading ? (
          <div className="py-24 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
            <span>Loading study materials...</span>
          </div>
        ) : years.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500 bg-white rounded-2xl border border-slate-100 p-8 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <h4 className="text-sm font-bold text-slate-700">No Active Semesters Enabled</h4>
            <p className="text-[11px] max-w-md mx-auto">
              System Admin has not enabled any active semesters for your department yet.
            </p>
          </div>
        ) : paginatedNotes.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-100 p-8 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <h4 className="text-sm font-bold text-slate-700">No Materials Found</h4>
            <p className="text-[11px] max-w-md mx-auto">
              Subject Teachers have not published any study materials for this selection yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedNotes.map((note) => (
              <div
                key={note.id}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3 flex flex-col justify-between hover:border-teal-200 transition"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="w-8 h-8 rounded-xl bg-teal-50 flex items-center justify-center text-teal-700">
                      <FileText className="w-4 h-4" />
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[9.5px] font-bold border uppercase ${getBadgeColor(
                        note.file_type
                      )}`}
                    >
                      {note.file_type || 'FILE'}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-black text-slate-900 leading-snug line-clamp-1">
                      {note.title}
                    </h4>
                    <p className="text-[11px] font-bold text-teal-700 mt-0.5 truncate">
                      {note.subject_code} · {note.subject_name}
                    </p>
                  </div>

                  {note.description && (
                    <p className="text-[11px] text-slate-500 font-medium line-clamp-2 leading-relaxed">
                      {note.description}
                    </p>
                  )}
                </div>

                <div className="pt-2.5 border-t border-slate-100 space-y-2">
                  <div className="text-[10px] text-slate-400 font-medium space-y-0.5">
                    <p>
                      {note.uploaded_by_name} {note.uploaded_at && `· ${note.uploaded_at}`}
                    </p>
                    <p>
                      {[note.module, note.category, note.reference_type, note.file_size_display]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Published
                    </span>

                    {note.file_url && (
                      <div className="flex items-center gap-1.5">
                        <a
                          href={note.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700"
                        >
                          <ExternalLink className="w-3 h-3" /> View
                        </a>
                        <a
                          href={note.file_url}
                          download={note.file_name || true}
                          className="inline-flex items-center gap-1 px-3 py-1 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-lg text-xs font-semibold"
                        >
                          <Download className="w-3 h-3" /> Download
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
          <span>
            Showing {filteredNotes.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
            {Math.min(currentPage * pageSize, filteredNotes.length)} of {filteredNotes.length} records
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
