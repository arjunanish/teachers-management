import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  BookOpen,
  Download,
  FileText,
  Loader2,
  CheckCircle2,
  X,
  Upload,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';

export default function HodStudentNotes() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes', active: true },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState(
    searchParams.get('batch') || location.state?.batch || ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );
  const [subjects, setSubjects] = useState([]);
  const [uploadedNotes, setUploadedNotes] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('ALL');
  const [selectedFileTypeFilter, setSelectedFileTypeFilter] = useState('ALL');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState('NEWEST');

  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 6;

  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadFormData, setUploadFormData] = useState({
    title: '',
    subject_id: '',
    category: 'NOTES',
    file_type: 'PDF',
    module: 'Unit 1',
    description: '',
    file: null,
  });
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchAdminCohorts = async () => {
      try {
        setLoading(true);
        const [govRes, basketRes] = await Promise.all([
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService.getCourseBaskets({ is_active: true }).catch(() => []),
        ]);

        if (!isMounted) return;

        const govList = Array.isArray(govRes) ? govRes : [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];

        const allowedPairs = new Set();
        govList.forEach((g) => {
          (g.enabled_semesters || []).forEach((s) => {
            allowedPairs.add(`${g.name}::${Number(s)}`);
          });
        });

        const filteredBaskets = rawBaskets.filter((b) => {
          const bName = b.admission_batch || b.academic_year_name;
          if (!bName || bName === 'College Level') return false;
          if (allowedPairs.size > 0) {
            return allowedPairs.has(`${bName}::${Number(b.semester_number)}`);
          }
          return true;
        });

        const formatted = filteredBaskets.map((b) => ({
          class_id: String(b.academic_class || b.academic_class_id || b.id),
          batch_name: b.admission_batch || b.academic_year_name || '',
          sem_number: Number(b.semester_number),
        }));

        setCohorts(formatted);

        if (formatted.length > 0) {
          const validBatch =
            selectedBatch && formatted.some((c) => c.batch_name === selectedBatch)
              ? selectedBatch
              : formatted[0].batch_name;
          setSelectedBatch(validBatch);

          const semsForBatch = formatted
            .filter((c) => c.batch_name === validBatch)
            .map((c) => String(c.sem_number));

          if (!selectedSemester || !semsForBatch.includes(String(selectedSemester))) {
            setSelectedSemester(semsForBatch[0] || '');
          }
        } else {
          setSelectedBatch('');
          setSelectedSemester('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load notes context:', err);
        if (isMounted) setLoading(false);
      }
    };

    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, []);

  const availableBatches = useMemo(() => {
    return Array.from(new Set(cohorts.map((c) => c.batch_name)));
  }, [cohorts]);

  const availableSemesters = useMemo(() => {
    if (!selectedBatch) return [];
    return cohorts
      .filter((c) => c.batch_name === selectedBatch)
      .map((c) => c.sem_number)
      .sort((a, b) => a - b);
  }, [cohorts, selectedBatch]);

  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  const currentCohort = useMemo(() => {
    return (
      cohorts.find(
        (c) => c.batch_name === selectedBatch && String(c.sem_number) === String(selectedSemester)
      ) || null
    );
  }, [cohorts, selectedBatch, selectedSemester]);

  useEffect(() => {
    if (currentCohort) {
      setSearchParams(
        {
          batch: currentCohort.batch_name,
          semester: String(currentCohort.sem_number),
          classId: String(currentCohort.class_id),
        },
        { replace: true }
      );
    }
  }, [currentCohort, setSearchParams]);

  const loadSubjectsAndNotes = useCallback(async () => {
    if (!currentCohort?.class_id || !selectedSemester) {
      setSubjects([]);
      setUploadedNotes([]);
      setLoading(false);
      return;
    }

    try {
      setNotesLoading(true);
      const [basketData, notesRes] = await Promise.all([
        hodService
          .getCourseBasketByContext({
            academic_class_id: currentCohort.class_id,
            semester: selectedSemester,
          })
          .catch(() => null),
        typeof hodService.getSubjectNotes === 'function'
          ? hodService
              .getSubjectNotes({
                academic_class: currentCohort.class_id,
                semester: selectedSemester,
              })
              .catch(() => [])
          : apiClient
              .get('/faculty/subject-notes/', {
                params: {
                  academic_class: currentCohort.class_id,
                  semester: selectedSemester,
                },
              })
              .then((r) => (Array.isArray(r.data) ? r.data : r.data?.results || []))
              .catch(() => []),
      ]);

      const realSubs = (basketData?.allocated_subjects || basketData?.subjects || []).filter(
        (s) => s.is_active !== false
      );
      setSubjects(
        realSubs.map((s) => ({
          id: String(s.subject_id || s.id),
          code: s.code || s.subject_code,
          name: s.name || s.subject_name,
          faculty_name: s.assigned_teacher_name || s.teacher_name || 'Faculty',
        }))
      );
      setSelectedSubjectFilter('ALL');

      const normalizedNotes = (Array.isArray(notesRes) ? notesRes : []).map((n) => ({
        id: n.id,
        title: n.title,
        subject_id: String(n.subject || n.subject_id || ''),
        subject_code: n.subject_code || '',
        subject_name: n.subject_name || '',
        category: (n.category || 'NOTES').toUpperCase(),
        file_type: (n.file_type || 'PDF').toUpperCase(),
        module: n.module || '',
        description: n.description || '',
        faculty_name: n.uploaded_by_name || n.faculty_name || 'Faculty',
        date_display: n.created_at
          ? new Date(n.created_at).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : '',
        file_size: n.file_size || '',
        pages_display: n.pages_display || '',
        file_url: n.file_url || n.file || null,
        status: n.status || 'Published',
      }));

      setUploadedNotes(normalizedNotes);
    } catch (err) {
      console.error('Failed to load notes:', err);
      setUploadedNotes([]);
    } finally {
      setLoading(false);
      setNotesLoading(false);
    }
  }, [currentCohort?.class_id, selectedSemester]);

  useEffect(() => {
    loadSubjectsAndNotes();
  }, [loadSubjectsAndNotes]);

  const categoryCounts = useMemo(() => {
    const total = uploadedNotes.length;
    const notesCount = uploadedNotes.filter((n) => n.category === 'NOTES').length;
    const slidesCount = uploadedNotes.filter((n) => n.category === 'SLIDES').length;
    const practiceCount = uploadedNotes.filter((n) => n.category === 'PRACTICE').length;
    return { total, notesCount, slidesCount, practiceCount };
  }, [uploadedNotes]);

  const filteredNotes = useMemo(() => {
    return uploadedNotes
      .filter((n) => {
        const q = searchQuery.toLowerCase().trim();
        const matchSearch =
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.subject_name.toLowerCase().includes(q) ||
          n.subject_code.toLowerCase().includes(q) ||
          n.faculty_name.toLowerCase().includes(q);

        const matchSubject =
          selectedSubjectFilter === 'ALL' ||
          String(n.subject_id) === String(selectedSubjectFilter);
        const matchFileType =
          selectedFileTypeFilter === 'ALL' ||
          n.file_type.toUpperCase() === selectedFileTypeFilter.toUpperCase();
        const matchCategory =
          activeCategoryFilter === 'ALL' || n.category === activeCategoryFilter;

        return matchSearch && matchSubject && matchFileType && matchCategory;
      })
      .sort((a, b) => {
        if (sortOrder === 'TITLE') return a.title.localeCompare(b.title);
        return 0;
      });
  }, [
    uploadedNotes,
    searchQuery,
    selectedSubjectFilter,
    selectedFileTypeFilter,
    activeCategoryFilter,
    sortOrder,
  ]);

  const totalPages = Math.ceil(filteredNotes.length / pageSize) || 1;
  const paginatedNotes = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredNotes.slice(start, start + pageSize);
  }, [filteredNotes, currentPage, pageSize]);

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!uploadFormData.title || !uploadFormData.subject_id || !currentCohort?.class_id) {
      alert('Please select a subject and enter title.');
      return;
    }

    try {
      setUploading(true);
      const matchedSub = subjects.find(
        (s) => String(s.id) === String(uploadFormData.subject_id)
      );

      const payload = new FormData();
      payload.append('title', uploadFormData.title);
      payload.append('subject', uploadFormData.subject_id);
      payload.append('academic_class', currentCohort.class_id);
      payload.append('semester', selectedSemester);
      payload.append('category', uploadFormData.category);
      payload.append('file_type', uploadFormData.file_type);
      payload.append('module', uploadFormData.module);
      payload.append('description', uploadFormData.description);
      if (uploadFormData.file) {
        payload.append('file', uploadFormData.file);
      }

      if (typeof hodService.uploadSubjectNote === 'function') {
        await hodService.uploadSubjectNote(payload);
      } else {
        await apiClient.post('/faculty/subject-notes/', payload, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }

      setIsUploadModalOpen(false);
      setUploadFormData({
        title: '',
        subject_id: subjects[0]?.id || '',
        category: 'NOTES',
        file_type: 'PDF',
        module: 'Unit 1',
        description: '',
        file: null,
      });
      setActionMsg({
        type: 'success',
        text: `Material uploaded and published successfully for ${matchedSub?.name || 'subject'}!`,
      });
      setTimeout(() => setActionMsg(null), 4000);
      await loadSubjectsAndNotes();
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to upload material.');
    } finally {
      setUploading(false);
    }
  };

  const getBadgeColor = (type) => {
    switch (type.toUpperCase()) {
      case 'PDF':
        return 'bg-cyan-50 text-cyan-800 border-cyan-200';
      case 'PPTX':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      case 'XLSX':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'DOCX':
        return 'bg-blue-50 text-blue-800 border-blue-200';
      default:
        return 'bg-teal-50 text-teal-800 border-teal-200';
    }
  };

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (currentCohort?.class_id) params.set('classId', String(currentCohort.class_id));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: currentCohort?.class_id,
        batch: selectedBatch,
        semester: selectedSemester,
      },
    });
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 px-3 sm:px-0 font-sans text-slate-800">
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/hod/students')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Notes</h1>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            Browse, manage and share academic notes and learning materials.
          </p>
        </div>

        <button
          type="button"
          disabled={subjects.length === 0}
          onClick={() => {
            if (subjects.length > 0) {
              setUploadFormData((prev) => ({ ...prev, subject_id: String(subjects[0].id) }));
            }
            setIsUploadModalOpen(true);
          }}
          className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50 self-start sm:self-auto"
        >
          <Upload className="w-3.5 h-3.5" /> Upload material
        </button>
      </div>

      {/* Sub-Navigation Tabs */}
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

      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search title, course or faculty"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
            />
          </div>

          <div>
            <select
              value={selectedBatch}
              onChange={(e) => {
                setSelectedBatch(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer focus:border-teal-700"
            >
              {availableBatches.length === 0 ? (
                <option value="">No Active Batches</option>
              ) : (
                availableBatches.map((b) => (
                  <option key={b} value={b}>
                    Batch · {b}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <select
              value={selectedSemester}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer focus:ring-1 focus:ring-teal-500"
            >
              {availableSemesters.length === 0 ? (
                <option value="">No Semesters Enabled</option>
              ) : (
                availableSemesters.map((sNum) => (
                  <option key={sNum} value={sNum}>
                    Semester - {sNum}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <select
              value={selectedSubjectFilter}
              onChange={(e) => {
                setSelectedSubjectFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">Subject - All</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={selectedFileTypeFilter}
              onChange={(e) => {
                setSelectedFileTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">File type - All</option>
              <option value="PDF">PDF Documents</option>
              <option value="PPTX">PowerPoint Slides</option>
              <option value="XLSX">Spreadsheets</option>
              <option value="DOCX">Word Documents</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2 border-t border-slate-100 text-xs font-semibold overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => {
              setActiveCategoryFilter('ALL');
              setCurrentPage(1);
            }}
            className={`cursor-pointer transition whitespace-nowrap ${
              activeCategoryFilter === 'ALL'
                ? 'text-teal-800 font-bold underline underline-offset-4'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            All materials · {categoryCounts.total}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryFilter('NOTES');
              setCurrentPage(1);
            }}
            className={`cursor-pointer transition whitespace-nowrap ${
              activeCategoryFilter === 'NOTES'
                ? 'text-teal-800 font-bold underline underline-offset-4'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Notes · {categoryCounts.notesCount}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryFilter('SLIDES');
              setCurrentPage(1);
            }}
            className={`cursor-pointer transition whitespace-nowrap ${
              activeCategoryFilter === 'SLIDES'
                ? 'text-teal-800 font-bold underline underline-offset-4'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Slides · {categoryCounts.slidesCount}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryFilter('PRACTICE');
              setCurrentPage(1);
            }}
            className={`cursor-pointer transition whitespace-nowrap ${
              activeCategoryFilter === 'PRACTICE'
                ? 'text-teal-800 font-bold underline underline-offset-4'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Practice materials · {categoryCounts.practiceCount}
          </button>
        </div>
      </div>

      {/* Notes Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Semester {selectedSemester || '—'} materials
          </h3>

          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 outline-none cursor-pointer"
          >
            <option value="NEWEST">Sort - Newest first</option>
            <option value="TITLE">Sort - Title (A–Z)</option>
          </select>
        </div>

        {loading || notesLoading ? (
          <div className="py-24 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
            <span>Loading uploaded learning materials for Semester {selectedSemester}...</span>
          </div>
        ) : paginatedNotes.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-100 p-8 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <h4 className="text-sm font-bold text-slate-700">No Materials Uploaded Yet</h4>
            <p className="text-[11px] max-w-md mx-auto">
              Faculty have not uploaded any notes, slides, or practice materials for Semester{' '}
              {selectedSemester || '—'} ({selectedBatch || '—'}) yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedNotes.map((note) => (
              <div
                key={note.id}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3 flex flex-col justify-between hover:border-teal-200 transition group"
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
                      {note.file_type}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-black text-slate-900 leading-snug line-clamp-1">
                      {note.title}
                    </h4>
                    <p className="text-[11px] font-bold text-teal-700 mt-0.5 truncate">
                      {note.subject_code} - {note.subject_name}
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
                      {note.faculty_name} {note.date_display && `· ${note.date_display}`}
                    </p>
                    <p>
                      {[note.module, note.file_size, `Semester ${selectedSemester}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {note.status}
                    </span>

                    {note.file_url && (
                      <a
                        href={note.file_url}
                        download
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
                      >
                        <Download className="w-3 h-3 text-slate-500" /> Download
                      </a>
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
            {Math.min(currentPage * pageSize, filteredNotes.length)} of {filteredNotes.length}{' '}
            records
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Previous
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setCurrentPage(pageNum)}
                  className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                    currentPage === pageNum
                      ? 'bg-teal-50 text-teal-800 border border-teal-300'
                      : 'hover:bg-slate-100 text-slate-600'
                  }`}
                >
                  {pageNum}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Upload Material Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Upload className="w-4 h-4 text-teal-700" />
                  Upload Academic Material
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Publish notes, slides, or lab worksheets for Semester {selectedSemester} students.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsUploadModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Material Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Unit 1 Architecture & Functions Guide"
                  value={uploadFormData.title}
                  onChange={(e) => setUploadFormData({ ...uploadFormData, title: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Subject Course *</label>
                  <select
                    required
                    value={uploadFormData.subject_id}
                    onChange={(e) =>
                      setUploadFormData({ ...uploadFormData, subject_id: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} · {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Category *</label>
                  <select
                    value={uploadFormData.category}
                    onChange={(e) =>
                      setUploadFormData({ ...uploadFormData, category: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="NOTES">Notes</option>
                    <option value="SLIDES">Slides</option>
                    <option value="PRACTICE">Practice Materials</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">File Format *</label>
                  <select
                    value={uploadFormData.file_type}
                    onChange={(e) =>
                      setUploadFormData({ ...uploadFormData, file_type: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="PDF">PDF Document</option>
                    <option value="PPTX">PowerPoint (PPTX)</option>
                    <option value="XLSX">Excel Spreadsheet (XLSX)</option>
                    <option value="DOCX">Word Document (DOCX)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Module / Unit</label>
                  <input
                    type="text"
                    placeholder="e.g. Unit 1"
                    value={uploadFormData.module}
                    onChange={(e) =>
                      setUploadFormData({ ...uploadFormData, module: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Select File *</label>
                <input
                  type="file"
                  required
                  onChange={(e) =>
                    setUploadFormData({ ...uploadFormData, file: e.target.files[0] })
                  }
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Description</label>
                <textarea
                  rows={2}
                  placeholder="Short summary of topics covered..."
                  value={uploadFormData.description}
                  onChange={(e) =>
                    setUploadFormData({ ...uploadFormData, description: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsUploadModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Publish Material
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}