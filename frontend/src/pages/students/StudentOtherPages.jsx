import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Search,
} from 'lucide-react';
import studentService from '../../api/studentService';

export { default as StudentProfile } from './StudentProfile';
export { default as StudentProgressReport } from './StudentProgressReport';
export { default as StudentDisciplinary } from './StudentDisciplinaryRecords';
export { default as StudentDisciplinaryRecords } from './StudentDisciplinaryRecords';

export function StudentNotes() {
  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(false);
  const [error, setError] = useState('');

  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [notes, setNotes] = useState([]);

  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadOptions = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const optData = await studentService.getLectureNotesOptions();
      const sems = Array.isArray(optData?.semesters) ? optData.semesters : [];
      const subs = Array.isArray(optData?.subjects) ? optData.subjects : [];
      setSemesters(sems);
      setSubjects(subs);
      if (sems.length > 0) {
        setSelectedSemester((prev) =>
          prev && sems.some((s) => String(s.semester_number) === String(prev))
            ? prev
            : String(sems[0].semester_number)
        );
      } else {
        setSelectedSemester('');
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load study material options.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOptions();
  }, [loadOptions]);

  const subjectsInSemester = useMemo(() => {
    if (!selectedSemester) return [];
    return subjects.filter(
      (s) => String(s.semester_number) === String(selectedSemester)
    );
  }, [subjects, selectedSemester]);

  const loadNotes = useCallback(async () => {
    if (!selectedSemester) {
      setNotes([]);
      return;
    }
    try {
      setNotesLoading(true);
      const data = await studentService.getLectureNotes({
        semester_number: selectedSemester,
      });
      setNotes(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load lecture notes.');
      setNotes([]);
    } finally {
      setNotesLoading(false);
    }
  }, [selectedSemester]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  const categories = useMemo(() => {
    const set = new Set(notes.map((n) => n.category).filter(Boolean));
    return Array.from(set).sort();
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (selectedSubjectId !== 'ALL' && String(n.subject_id) !== String(selectedSubjectId)) {
        return false;
      }
      if (selectedCategory !== 'ALL' && n.category !== selectedCategory) {
        return false;
      }
      if (q) {
        const hay = `${n.title || ''} ${n.module || ''} ${n.subject_name || ''} ${n.subject_code || ''} ${n.uploaded_by_name || ''} ${n.reference_type || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, selectedSubjectId, selectedCategory, searchQuery]);

  const noteCountBySubject = useMemo(() => {
    const map = {};
    notes.forEach((n) => {
      const k = String(n.subject_id);
      map[k] = (map[k] || 0) + 1;
    });
    return map;
  }, [notes]);

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading study materials...</span>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4 text-slate-800">
      <div className="bg-white rounded-2xl border border-slate-200/85 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <BookMarked className="w-5 h-5 text-[#085447]" />
            Lecture Notes &amp; Study Materials
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Access notes, slides, and reference guides published by your assigned subject teachers for your active semester and registered subjects.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedSemester}
            onChange={(e) => {
              setSelectedSemester(e.target.value);
              setSelectedSubjectId('ALL');
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-[#085447] focus:outline-none"
          >
            {semesters.length === 0 ? (
              <option value="">No Active Semesters Enabled</option>
            ) : (
              semesters.map((sem) => (
                <option key={sem.semester_number} value={String(sem.semester_number)}>
                  {sem.label || `Semester ${sem.semester_number}`}
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-2.5 text-xs font-semibold">
          {error}
        </div>
      )}

      {semesters.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-12 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-700">No Active Semesters Open</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Study materials become available here once System Admin enables your current semester.
          </p>
        </div>
      ) : (
        <>
          {/* Clickable Registered Subject Cards */}
          {subjectsInSemester.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedSubjectId('ALL')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  selectedSubjectId === 'ALL'
                    ? 'bg-[#085447] text-white border-[#085447] shadow-2xs'
                    : 'bg-white text-slate-800 border-slate-200 hover:border-[#085447]/40'
                }`}
              >
                <p className="text-[10px] font-bold uppercase opacity-75">All Registered</p>
                <p className="text-xs font-bold mt-0.5 truncate">All Subjects</p>
                <p className="text-[10.5px] opacity-80 mt-1">{notes.length} material(s)</p>
              </button>

              {subjectsInSemester.map((sub) => {
                const isSelected = String(selectedSubjectId) === String(sub.subject_id);
                const count = noteCountBySubject[String(sub.subject_id)] || 0;
                return (
                  <button
                    key={sub.subject_id}
                    type="button"
                    onClick={() => setSelectedSubjectId(String(sub.subject_id))}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#085447] text-white border-[#085447] shadow-2xs'
                        : 'bg-white text-slate-800 border-slate-200 hover:border-[#085447]/40'
                    }`}
                  >
                    <p className="text-[10px] font-mono font-bold opacity-80">{sub.subject_code}</p>
                    <p className="text-xs font-bold mt-0.5 line-clamp-1">{sub.subject_name}</p>
                    <p className="text-[10.5px] opacity-80 mt-1">{count} material(s)</p>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter Strip */}
          <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, module/topic, subject, or faculty..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#085447]"
              />
            </div>

            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Registered Subjects ({subjectsInSemester.length})</option>
              {subjectsInSemester.map((sub) => (
                <option key={sub.subject_id} value={String(sub.subject_id)}>
                  {sub.subject_code} · {sub.subject_name}
                </option>
              ))}
            </select>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Structured Notes Table */}
          <div className="bg-white rounded-2xl border border-slate-200/85 overflow-hidden shadow-2xs">
            {notesLoading ? (
              <div className="py-14 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
                <span className="text-xs font-semibold">Loading study materials...</span>
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">No Study Materials Available</p>
                <p className="text-[11px] text-slate-500">
                  No lecture notes have been published for this semester and subject selection yet.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-3">Module / Topic</th>
                      <th className="py-3 px-3">Title</th>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">Reference Type</th>
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredNotes.map((n) => (
                      <tr key={n.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <span className="font-mono font-bold text-[#085447] text-[11px]">
                            {n.subject_code}
                          </span>
                          <p className="font-semibold text-slate-800">{n.subject_name}</p>
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-700">
                          {n.module || '—'}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-900">{n.title}</p>
                          {n.description && (
                            <p className="text-[11px] text-slate-500 line-clamp-1">{n.description}</p>
                          )}
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            By {n.uploaded_by_name}
                            {n.file_size_display ? ` · ${n.file_size_display}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                            {n.category || 'Lecture Notes'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600 font-medium">
                          {n.reference_type || '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                          {n.uploaded_at}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {n.file_url ? (
                            <div className="inline-flex items-center gap-1.5">
                              <a
                                href={n.file_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                              >
                                <ExternalLink className="w-3 h-3" /> View
                              </a>
                              <a
                                href={n.file_url}
                                download={n.file_name || true}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#085447] text-white text-[11px] font-bold hover:bg-[#064238]"
                              >
                                <Download className="w-3 h-3" /> Download
                              </a>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">No file</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
