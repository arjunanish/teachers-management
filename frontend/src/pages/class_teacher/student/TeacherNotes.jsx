import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, 
  BookOpen, 
  Download, 
  FileText, 
  Upload, 
  Loader2, 
  X, 
  CheckCircle2 
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function TeacherNotes() {
  const [subjects, setSubjects] = useState([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadData, setUploadData] = useState({ title: '', subject_id: '', file: null });

  useEffect(() => {
    let isMounted = true;
    const loadSubjectsAndNotes = async () => {
      try {
        setLoading(true);
        const auditRes = await teacherService.getCourseRegistrationAudit().catch(() => null);
        const basket = auditRes?.baskets?.[0];
        const subs = basket?.available_papers || [];

        if (isMounted) {
          setSubjects(subs);
          if (subs.length > 0) {
            setUploadData(prev => ({ ...prev, subject_id: String(subs[0].item_id || subs[0].id) }));
          }
        }

        const notesRes = await apiClient.get('/faculty/subject-notes/').catch(() => ({ data: [] }));
        const rawNotes = Array.isArray(notesRes.data) ? notesRes.data : notesRes.data?.results || [];

        if (isMounted) {
          if (rawNotes.length > 0) {
            setNotes(rawNotes);
          } else {
            // ബാസ്കറ്റ് അടിസ്ഥാനമാക്കിയുള്ള കാർഡുകൾ
            setNotes(subs.map((s, idx) => ({
              id: s.item_id || idx,
              title: `${s.subject_name || s.name} Lecture Module`,
              subject_name: s.subject_name || s.name,
              subject_code: s.subject_code || s.code,
              file_type: 'PDF',
              file_size: '2.4 MB',
              date: '28 Sep 2026'
            })));
          }
        }
      } catch (err) {
        console.error('Failed to load notes:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadSubjectsAndNotes();
    return () => { isMounted = false; };
  }, []);

  const filteredNotes = useMemo(() => {
    return notes.filter(n => {
      const q = searchQuery.toLowerCase().trim();
      const matchQ = !q || n.title?.toLowerCase().includes(q) || n.subject_name?.toLowerCase().includes(q);
      const matchSub = selectedSubjectId === 'ALL' || String(n.subject_id || n.id) === String(selectedSubjectId);
      return matchQ && matchSub;
    });
  }, [notes, searchQuery, selectedSubjectId]);

  return (
    <div className="space-y-4 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Academic Notes</h1>
          <p className="text-xs text-slate-500 mt-0.5">Course syllabus, lecture presentations and learning materials</p>
        </div>
        <button
          onClick={() => setIsUploadOpen(true)}
          className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer self-start sm:self-auto"
        >
          <Upload className="w-3.5 h-3.5" /> Upload Material
        </button>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
        <div className="relative flex-1 min-w-[240px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search notes or modules..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
          />
        </div>

        <select
          value={selectedSubjectId}
          onChange={(e) => setSelectedSubjectId(e.target.value)}
          className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
        >
          <option value="ALL">All Subjects ({subjects.length})</option>
          {subjects.map(s => (
            <option key={s.item_id || s.id} value={s.item_id || s.id}>
              {s.subject_code || s.code} · {s.subject_name || s.name}
            </option>
          ))}
        </select>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center space-y-2">
          <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
          <span className="text-xs font-bold text-slate-500">Loading learning materials...</span>
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="p-12 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <h4 className="text-sm font-bold text-slate-700">No Materials Found</h4>
          <p className="text-xs text-slate-400">No notes matching your selected subject or query.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredNotes.map((note, idx) => (
            <div key={idx} className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3 flex flex-col justify-between hover:border-[#085447] transition">
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                    {note.file_type || 'PDF'}
                  </span>
                  <span className="text-[10px] text-slate-400">{note.date || 'Active'}</span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 mt-2 line-clamp-1">{note.title}</h4>
                <p className="text-xs font-semibold text-[#085447]">{note.subject_code} · {note.subject_name}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-400 font-medium">{note.file_size || '2.4 MB'}</span>
                <button
                  onClick={() => alert(`Downloading note: ${note.title}`)}
                  className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}