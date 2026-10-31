import React, { useState, useEffect, useMemo } from 'react';
import {
  BookOpen,
  FileText,
  Download,
  Plus,
  Search,
  ArrowLeft,
  Trash2,
  Edit2,
  Clock,
  User,
  Folder,
  Loader2,
  X,
  ExternalLink,
  UploadCloud,
  CheckCircle2
} from 'lucide-react';
import apiClient from '../../api/client';

export default function TeacherNotes() {
  // Navigation State: 'CARDS' | 'NOTES_LIST'
  const [viewMode, setViewMode] = useState('CARDS');
  const [selectedSubject, setSelectedSubject] = useState(null);

  const [subjects, setSubjects] = useState([]);
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(false);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedModule, setSelectedModule] = useState('ALL');

  // Upload/Edit Modal State
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteModule, setNoteModule] = useState('Module 1');
  const [noteDescription, setNoteDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionMessage, setActionMessage] = useState('');

  // 1. Load Subject Cards
  const loadSubjects = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/faculty/notes/subjects/');
      setSubjects(res.data?.subjects || []);
    } catch (err) {
      console.error('Failed to load subjects:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSubjects();
  }, []);

  // 2. Load Notes for a Selected Subject
  const loadNotesForSubject = async (sub) => {
    try {
      setNotesLoading(true);
      setSelectedSubject(sub);
      setViewMode('NOTES_LIST');
      const res = await apiClient.get('/faculty/notes/', {
        params: { subject_id: sub.subject_id }
      });
      setNotes(res.data || []);
    } catch (err) {
      console.error('Failed to load notes:', err);
    } finally {
      setNotesLoading(false);
    }
  };

  // Filtered Notes
  const filteredNotes = useMemo(() => {
    return notes.filter((n) => {
      if (selectedModule !== 'ALL' && n.module !== selectedModule) return false;
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchTitle = (n.title || '').toLowerCase().includes(q);
        const matchDesc = (n.description || '').toLowerCase().includes(q);
        const matchTeacher = (n.uploaded_by || '').toLowerCase().includes(q);
        if (!matchTitle && !matchDesc && !matchTeacher) return false;
      }
      return true;
    });
  }, [notes, searchQuery, selectedModule]);

  // Open Modal for New Upload
  const handleOpenUpload = () => {
    setEditingNoteId(null);
    setNoteTitle('');
    setNoteModule('Module 1');
    setNoteDescription('');
    setSelectedFile(null);
    setShowUploadModal(true);
  };

  // Open Modal for Edit
  const handleOpenEdit = (n) => {
    setEditingNoteId(n.id);
    setNoteTitle(n.title);
    setNoteModule(n.module);
    setNoteDescription(n.description);
    setSelectedFile(null);
    setShowUploadModal(true);
  };

  // Submit Note (Create or Update)
  const handleSubmitNote = async (e) => {
    e.preventDefault();
    if (!noteTitle.trim()) {
      alert('Please enter a note title.');
      return;
    }

    try {
      setSubmitting(true);
      const formData = new FormData();
      formData.append('title', noteTitle.trim());
      formData.append('module', noteModule);
      formData.append('description', noteDescription.trim());
      if (selectedFile) {
        formData.append('file', selectedFile);
      }

      if (editingNoteId) {
        await apiClient.patch(`/faculty/notes/${editingNoteId}/`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        setActionMessage('Study note updated successfully.');
      } else {
        formData.append('subject_id', selectedSubject.subject_id);
        await apiClient.post('/faculty/notes/', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        setActionMessage('Study note uploaded and shared with students.');
      }

      setShowUploadModal(false);
      setTimeout(() => setActionMessage(''), 3500);
      loadNotesForSubject(selectedSubject);
      loadSubjects();
    } catch (err) {
      console.error('Failed to save note:', err);
      alert('Failed to save study note.');
    } finally {
      setSubmitting(false);
    }
  };

  // Delete Note
  const handleDeleteNote = async (noteId) => {
    if (!window.confirm('Are you sure you want to delete this study note?')) return;
    try {
      await apiClient.delete(`/faculty/notes/${noteId}/`);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      loadSubjects();
      setActionMessage('Note removed successfully.');
      setTimeout(() => setActionMessage(''), 3500);
    } catch (err) {
      console.error('Failed to delete note:', err);
      alert('Failed to delete note.');
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3 font-sans">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading semester subjects & materials...</span>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 1. SUBJECTS GRID VIEW (Main Cards Hub)
  // -------------------------------------------------------------
  if (viewMode === 'CARDS') {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-400 mb-1">
            <span>Class teacher</span>
            <span>&rsaquo;</span>
            <span className="text-slate-700 font-bold">Notes & Study Material</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Notes Management</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Select a subject to view, upload, and organize study notes, presentations, and lab manuals.
          </p>
        </div>

        {subjects.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-700">No Subjects Assigned</h3>
            <p className="text-xs text-slate-400">
              There are no active subjects allocated by the HOD for this class cohort yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {subjects.map((sub) => (
              <div
                key={sub.subject_id}
                className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs hover:border-slate-300 hover:shadow-md transition flex flex-col justify-between group"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#085447] flex items-center justify-center font-bold">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 font-mono">
                      {sub.subject_code}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-slate-900 group-hover:text-[#085447] transition">
                      {sub.subject_name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <span>{sub.faculty_name}</span>
                    </p>
                  </div>
                </div>

                <div className="pt-5 mt-4 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 font-mono">
                    {sub.notes_count} {sub.notes_count === 1 ? 'Note' : 'Notes'}
                  </span>

                  <button
                    onClick={() => loadNotesForSubject(sub)}
                    className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer"
                  >
                    <span>View Notes</span>
                    <span>&rarr;</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------
  // 2. DETAILED NOTES LIST VIEW (Inside a Subject)
  // -------------------------------------------------------------
  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            onClick={() => setViewMode('CARDS')}
            className="flex items-center gap-1 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Subjects</span>
          </button>

          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            {selectedSubject?.subject_name}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 font-mono">
            {selectedSubject?.subject_code} · Taught by {selectedSubject?.faculty_name} · {notes.length} uploaded files
          </p>
        </div>

        <button
          onClick={handleOpenUpload}
          className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Upload Note</span>
        </button>
      </div>

      {actionMessage && (
        <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{actionMessage}</span>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search notes by title or keyword..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
          {['ALL', 'Module 1', 'Module 2', 'Module 3', 'Module 4', 'Revision'].map((m) => (
            <button
              key={m}
              onClick={() => setSelectedModule(m)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                selectedModule === m
                  ? 'bg-[#085447] text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {m === 'ALL' ? 'All Modules' : m}
            </button>
          ))}
        </div>
      </div>

      {/* Notes Cards Stream */}
      {notesLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-16 flex flex-col items-center justify-center space-y-2">
          <Loader2 className="w-6 h-6 text-[#085447] animate-spin" />
          <span className="text-xs font-bold text-slate-500">Loading subject notes...</span>
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center space-y-2">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-700">No notes found</h3>
          <p className="text-xs text-slate-400">
            No notes uploaded under this module or search term. Click "Upload Note" to add one.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredNotes.map((n) => (
            <div
              key={n.id}
              className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs hover:border-slate-300 transition space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                      {n.module}
                    </span>
                    <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                  </div>
                  {n.description && (
                    <p className="text-xs text-slate-600 leading-relaxed font-normal pt-1">
                      {n.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                  {n.file_url && (
                    <a
                      href={n.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200/80 rounded-xl text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-100 transition shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </a>
                  )}

                  <button
                    onClick={() => handleOpenEdit(n)}
                    className="p-1.5 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl transition cursor-pointer"
                    title="Edit Note"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => handleDeleteNote(n.id)}
                    className="p-1.5 border border-rose-200 hover:bg-rose-50 text-rose-600 rounded-xl transition cursor-pointer"
                    title="Delete Note"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 font-mono">
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <User className="w-3 h-3 text-slate-400" />
                    <span className="text-slate-600 font-sans font-medium">{n.uploaded_by}</span>
                  </span>
                  <span>·</span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    <span>{n.uploaded_at}</span>
                  </span>
                </div>

                {n.file_name && (
                  <span className="text-slate-500 font-sans truncate max-w-[200px]">
                    📄 {n.file_name}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Upload / Edit Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 font-sans">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingNoteId ? 'Edit Study Note' : 'Upload Study Note'}
                </h2>
                <p className="text-xs text-slate-400">
                  {selectedSubject?.subject_name} ({selectedSubject?.subject_code})
                </p>
              </div>
              <button
                onClick={() => setShowUploadModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitNote} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Note Title</label>
                <input
                  type="text"
                  placeholder="e.g. PHP Syntax, Loops & Functions Notes"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Module / Unit</label>
                <select
                  value={noteModule}
                  onChange={(e) => setNoteModule(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium cursor-pointer"
                >
                  <option value="Module 1">Module 1</option>
                  <option value="Module 2">Module 2</option>
                  <option value="Module 3">Module 3</option>
                  <option value="Module 4">Module 4</option>
                  <option value="Module 5">Module 5</option>
                  <option value="Revision">Revision & Question Bank</option>
                  <option value="Lab Manual">Lab Manual & Exercises</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Key topics covered in this PDF..."
                  value={noteDescription}
                  onChange={(e) => setNoteDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium resize-none"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Attach PDF or Document
                </label>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.ppt,.pptx,.zip"
                  onChange={(e) => setSelectedFile(e.target.files[0])}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none text-slate-600 file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#085447] file:text-white cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingNoteId ? 'Update Note' : 'Upload Note'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}