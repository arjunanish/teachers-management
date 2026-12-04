import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Search,
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';

export default function TeacherNotes() {
  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(false);
  const [error, setError] = useState('');

  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [notes, setNotes] = useState([]);

  const [selectedYear, setSelectedYear] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadOptions = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await teacherService.getClassNotesOptions();
      const yrs = Array.isArray(data?.years) ? data.years : [];
      const sems = Array.isArray(data?.semesters) ? data.semesters : [];
      const cls = Array.isArray(data?.classes) ? data.classes : [];
      const subs = Array.isArray(data?.subjects) ? data.subjects : [];

      setYears(yrs);
      setSemesters(sems);
      setClasses(cls);
      setSubjects(subs);

      if (yrs.length > 0) {
        const firstYr = String(yrs[0].year_number);
        setSelectedYear(firstYr);
        const semsForYr = sems.filter((s) => String(s.year_number) === firstYr);
        setSelectedSemester(semsForYr[0] ? String(semsForYr[0].semester_number) : '');
      } else {
        setSelectedYear('');
        setSelectedSemester('');
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load class notes options.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOptions();
  }, [loadOptions]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return semesters;
    return semesters.filter((s) => String(s.year_number) === String(selectedYear));
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((s) => {
      if (selectedYear && String(s.year_number) !== String(selectedYear)) return false;
      if (selectedSemester && String(s.semester_number) !== String(selectedSemester)) return false;
      return true;
    });
  }, [subjects, selectedYear, selectedSemester]);

  const loadNotes = useCallback(async () => {
    if (!selectedSemester) {
      setNotes([]);
      return;
    }
    try {
      setNotesLoading(true);
      const params = {
        year_number: selectedYear,
        semester_number: selectedSemester,
      };
      if (selectedSubjectId && selectedSubjectId !== 'ALL') {
        params.subject_id = selectedSubjectId;
      }
      const list = await teacherService.getClassNotes(params);
      setNotes(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load class study materials.');
      setNotes([]);
    } finally {
      setNotesLoading(false);
    }
  }, [selectedYear, selectedSemester, selectedSubjectId]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  const categories = useMemo(() => {
    return Array.from(new Set(notes.map((n) => n.category).filter(Boolean))).sort();
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (selectedCategory !== 'ALL' && n.category !== selectedCategory) return false;
      if (q) {
        const hay = `${n.title || ''} ${n.module || ''} ${n.subject_name || ''} ${n.subject_code || ''} ${n.uploaded_by_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, selectedCategory, searchQuery]);

  return (
    <div className="space-y-4 max-w-7xl mx-auto pb-14 font-sans text-slate-800">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight">Class Study Materials</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {classes.length > 0
              ? `Read-only class view · ${classes.map((c) => c.name).join(', ')} (Uploaded by assigned Subject Teachers)`
              : 'View lecture notes and reference materials published for your assigned class.'}
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-2.5 text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Filter Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search notes, module, faculty..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
          />
        </div>

        <select
          value={selectedYear}
          onChange={(e) => {
            const yr = e.target.value;
            setSelectedYear(yr);
            const matchSem = semesters.find((s) => String(s.year_number) === String(yr));
            setSelectedSemester(matchSem ? String(matchSem.semester_number) : '');
            setSelectedSubjectId('ALL');
          }}
          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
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

        <select
          value={selectedSemester}
          disabled={!selectedYear}
          onChange={(e) => {
            setSelectedSemester(e.target.value);
            setSelectedSubjectId('ALL');
          }}
          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-[#085447] outline-none disabled:opacity-50"
        >
          {availableSemesters.length === 0 ? (
            <option value="">No Semesters Enabled</option>
          ) : (
            availableSemesters.map((s) => (
              <option key={s.semester_number} value={String(s.semester_number)}>
                {s.label || `Semester ${s.semester_number}`}
              </option>
            ))
          )}
        </select>

        <select
          value={selectedSubjectId}
          disabled={!selectedSemester}
          onChange={(e) => setSelectedSubjectId(e.target.value)}
          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none disabled:opacity-50"
        >
          <option value="ALL">All Class Subjects ({availableSubjects.length})</option>
          {availableSubjects.map((s) => (
            <option key={s.subject_id} value={String(s.subject_id)}>
              {s.subject_code} · {s.subject_name}
            </option>
          ))}
        </select>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
        >
          <option value="ALL">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      {/* Materials Grid */}
      {loading || notesLoading ? (
        <div className="py-20 flex flex-col items-center justify-center space-y-2">
          <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
          <span className="text-xs font-bold text-slate-500">Loading class study materials...</span>
        </div>
      ) : years.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-2xl border border-slate-200">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <h4 className="text-sm font-bold text-slate-700">No Active Semesters Enabled</h4>
          <p className="text-xs text-slate-500">
            Admin has not enabled any active semesters for your assigned class yet.
          </p>
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="p-12 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <h4 className="text-sm font-bold text-slate-700">No Materials Found</h4>
          <p className="text-xs text-slate-400">
            No study materials uploaded by Subject Teachers for this selection yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredNotes.map((note) => (
            <div
              key={note.id}
              className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-3 flex flex-col justify-between hover:border-[#085447]/50 transition"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                    {note.file_type || 'PDF'} · {note.category || 'Lecture Notes'}
                  </span>
                  <span className="text-[10px] text-slate-500">{note.uploaded_at}</span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 line-clamp-1">{note.title}</h4>
                <p className="text-xs font-semibold text-[#085447]">
                  {note.subject_code} · {note.subject_name}
                </p>
                <p className="text-[11px] text-slate-500">
                  {[note.module, note.reference_type, `By ${note.uploaded_by_name}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {note.description && (
                  <p className="text-[11px] text-slate-600 line-clamp-2">{note.description}</p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400 font-medium">
                  {note.file_size_display || 'Document'}
                </span>
                {note.file_url ? (
                  <div className="flex items-center gap-1.5">
                    <a
                      href={note.file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" /> View
                    </a>
                    <a
                      href={note.file_url}
                      download={note.file_name || true}
                      className="px-3 py-1.5 bg-[#085447] hover:bg-[#064238] text-white rounded-xl text-xs font-bold transition inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Download
                    </a>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">No attachment</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
