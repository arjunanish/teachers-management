import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Search,
  RefreshCw,
  AlertTriangle,
  Send,
  Paperclip,
  Plus,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

export default function ParentTeacherCommunication() {
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [selectedSemester, setSelectedSemester] = useState('');
  const [availableSemesters, setAvailableSemesters] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [activeTeacherId, setActiveTeacherId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [listMode, setListMode] = useState('CONVERSATIONS'); // 'CONVERSATIONS' | 'FACULTY'
  const [searchQuery, setSearchQuery] = useState('');
  const [draftText, setDraftText] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const [sendError, setSendError] = useState('');

  useEffect(() => {
    setSelectedSemester('');
    setActiveTeacherId(null);
    setMessages([]);
    setSendError('');
  }, [activeChildId]);

  const fetchTeachers = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setTeachers([]);
      return;
    }
    try {
      setLoading(true);
      setError('');

      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;
      if (selectedSemester) params.semester = selectedSemester;

      const res = await parentService.getCommunicationTeachers(params);
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.teachers)
        ? res.teachers
        : Array.isArray(res?.results)
        ? res.results
        : [];

      setTeachers(list);

      const sems = Array.isArray(res?.available_semesters)
        ? res.available_semesters.map(String)
        : [];
      if (sems.length > 0) setAvailableSemesters(sems);

      const resolvedSem =
        res?.selected_semester ??
        res?.current_semester ??
        (sems.length > 0 ? sems[sems.length - 1] : '');
      if (resolvedSem && !selectedSemester) {
        setSelectedSemester(String(resolvedSem));
      }

      if (list.length > 0) {
        setActiveTeacherId((prev) =>
          prev && list.some((t) => String(t.id) === String(prev))
            ? prev
            : list[0].id
        );
        if (!list.some((t) => t.has_conversation !== false)) {
          setListMode('FACULTY');
        }
      } else {
        setActiveTeacherId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load teachers list.'
      );
      setTeachers([]);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear, selectedSemester]);

  const fetchThread = useCallback(async () => {
    if (!activeTeacherId || !activeChildId || !parentService.getConversationMessages) {
      setMessages([]);
      return;
    }
    try {
      const params = {
        student_id: activeChildId,
        semester: selectedSemester || undefined,
      };
      if (academicYear) params.academic_year = academicYear;
      const res = await parentService.getConversationMessages(activeTeacherId, params);
      const thread = Array.isArray(res)
        ? res
        : Array.isArray(res?.messages)
        ? res.messages
        : Array.isArray(res?.results)
        ? res.results
        : [];
      setMessages(thread);
    } catch {
      setMessages([]);
    }
  }, [activeTeacherId, activeChildId, academicYear, selectedSemester]);

  useEffect(() => {
    fetchTeachers();
  }, [fetchTeachers]);

  useEffect(() => {
    fetchThread();
  }, [fetchThread]);

  const visibleTeachers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return teachers.filter((t) => {
      if (listMode === 'CONVERSATIONS' && t.has_conversation === false) return false;
      if (!q) return true;
      const hay = `${t.name || ''} ${t.role_label || t.role || ''} ${
        t.subject_name || t.subject || ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [teachers, listMode, searchQuery]);

  const activeTeacher = useMemo(
    () => teachers.find((t) => t.id === activeTeacherId) || null,
    [teachers, activeTeacherId]
  );

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!activeTeacherId || (!draftText.trim() && !attachmentFile)) return;

    try {
      setSending(true);
      setSendError('');
      const sent = await parentService.sendTeacherMessage({
        teacher_id: activeTeacherId,
        student_id: activeChildId,
        academic_year: academicYear || undefined,
        semester: selectedSemester || undefined,
        message: draftText.trim(),
        attachment: attachmentFile || undefined,
      });

      const appended = sent?.message_item ||
        sent || {
          id: `msg-${Date.now()}`,
          sender_type: 'PARENT',
          body: draftText.trim(),
          timestamp_label: 'Just now',
          status_label: 'Sent',
        };

      setMessages((prev) => [...prev, appended]);
      setTeachers((prev) =>
        prev.map((t) =>
          t.id === activeTeacherId
            ? {
                ...t,
                has_conversation: true,
                last_message_preview: appended.body || appended.attachment_name || draftText.trim(),
                last_message_time: appended.timestamp_label || 'Just now',
              }
            : t
        )
      );
      setListMode('CONVERSATIONS');
      setDraftText('');
      setAttachmentFile(null);
    } catch (err) {
      setSendError(err?.response?.data?.detail || err?.message || 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading teachers and messages...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">{error}</p>
        <button
          type="button"
          onClick={fetchTeachers}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            STAY CONNECTED
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            A conversation can make a difference
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Reach your child&apos;s class teacher and subject teachers in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {availableSemesters.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800">
              <span className="text-slate-400">Semester:</span>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                aria-label="Select semester"
                className="bg-transparent font-extrabold text-[#085447] outline-none cursor-pointer"
              >
                {availableSemesters.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => setListMode('FACULTY')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New message</span>
          </button>
        </div>
      </div>

      {/* Main Split: Teachers Directory (Left) & Chat Thread (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Sidebar: Teachers & Conversations */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3.5">
            <h2 className="text-sm font-bold text-slate-900">Teachers &amp; messages</h2>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search teacher or subject"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
              />
            </div>

            <div className="flex items-center gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => setListMode('CONVERSATIONS')}
                className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                  listMode === 'CONVERSATIONS'
                    ? 'bg-[#085447] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                Conversations
              </button>
              <button
                type="button"
                onClick={() => setListMode('FACULTY')}
                className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                  listMode === 'FACULTY'
                    ? 'bg-[#085447] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                Faculty
              </button>
            </div>

            {visibleTeachers.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No teachers found for this semester.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-0.5">
                {visibleTeachers.map((teacher) => {
                  const isSelected = activeTeacher?.id === teacher.id;
                  return (
                    <button
                      key={teacher.id}
                      type="button"
                      onClick={() => setActiveTeacherId(teacher.id)}
                      className={`w-full text-left p-3 rounded-xl transition cursor-pointer flex items-start justify-between gap-2 ${
                        isSelected ? 'bg-[#EAF6F2]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {teacher.name}
                        </p>
                        {(teacher.role_label || teacher.subject_name) && (
                          <p className="text-[11px] font-medium text-[#085447] truncate">
                            {[teacher.role_label, teacher.subject_name]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {teacher.last_message_preview && (
                          <p className="text-xs text-slate-500 truncate">
                            {teacher.last_message_preview}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        {teacher.last_message_time && (
                          <span className="text-[10px] text-slate-400">
                            {teacher.last_message_time}
                          </span>
                        )}
                        {teacher.unread_count > 0 && (
                          <span className="w-5 h-5 rounded-md bg-[#085447] text-white text-[10px] font-bold flex items-center justify-center">
                            {teacher.unread_count}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {activeTeacher?.office_email && (
            <div className="pt-3 border-t border-slate-100 text-xs">
              <p className="font-bold text-slate-800">College office</p>
              <p className="text-slate-400 mt-0.5">{activeTeacher.office_email}</p>
            </div>
          )}
        </div>

        {/* Right Conversation Panel */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col justify-between min-h-[520px] space-y-4">
          {!activeTeacher ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
              Select a teacher from the list to start or view a conversation.
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {/* Active Teacher Header */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3.5">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                      {activeTeacher.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {[activeTeacher.role_label, activeTeacher.subject_name]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  {activeTeacher.response_sla && (
                    <span className="px-3 py-1 rounded-full bg-[#EAF6F2] text-[#085447] text-[11px] font-semibold">
                      {activeTeacher.response_sla}
                    </span>
                  )}
                </div>

                {/* Contact & Office Hours Strip */}
                {(activeTeacher.email || activeTeacher.office_hours) && (
                  <div className="rounded-xl bg-[#F8FAF9] border border-slate-200/70 px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      {activeTeacher.email && (
                        <p className="font-semibold text-slate-700">{activeTeacher.email}</p>
                      )}
                      {activeTeacher.office_hours && (
                        <p className="text-[11px] text-slate-400">
                          {activeTeacher.office_hours}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Thread Messages */}
                <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                  {messages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-8">
                      No messages in this conversation yet. Send a message below.
                    </p>
                  ) : (
                    messages.map((msg, idx) => {
                      const isParent =
                        String(msg.sender_type || msg.sender || '').toUpperCase() === 'PARENT';
                      return (
                        <div
                          key={msg.id || idx}
                          className={`flex flex-col ${
                            isParent ? 'items-end' : 'items-start'
                          } space-y-1`}
                        >
                          <div
                            className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2 ${
                              isParent
                                ? 'bg-[#085447] text-white'
                                : 'bg-[#EAF6F2] text-slate-800'
                            }`}
                          >
                            {(msg.body || msg.text || msg.message) && (
                              <p className="whitespace-pre-line">{msg.body || msg.text || msg.message}</p>
                            )}
                            {msg.attachment_url && (
                              <button
                                type="button"
                                onClick={() =>
                                  parentService.downloadCommunicationAttachment(
                                    msg.id,
                                    msg.attachment_name || 'attachment'
                                  )
                                }
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  isParent
                                    ? 'bg-white/15 hover:bg-white/25 text-white'
                                    : 'bg-white hover:bg-slate-50 text-[#085447] border border-emerald-200'
                                }`}
                              >
                                <Paperclip className="w-3 h-3" />
                                <span>{msg.attachment_name || 'Download attachment'}</span>
                              </button>
                            )}
                          </div>
                          <span className="text-[10.5px] text-slate-400 px-1">
                            {[
                              msg.sender_name,
                              msg.timestamp_label || msg.created_at,
                              msg.status_label,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Message Composer */}
              <form
                onSubmit={handleSendMessage}
                className="pt-3 border-t border-slate-100 space-y-2.5"
              >
                {sendError && (
                  <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                    {sendError}
                  </p>
                )}
                <p className="text-[11px] text-slate-400">
                  Messages are visible only to you and the selected teacher.
                </p>

                <textarea
                  rows={2}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  placeholder="Write your message..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F8FAF9] border border-slate-200 text-xs sm:text-sm text-slate-800 outline-none focus:border-[#085447]"
                />

                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{attachmentFile ? attachmentFile.name : 'Attach a document'}</span>
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={sending || (!draftText.trim() && !attachmentFile)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                  >
                    <span>{sending ? 'Sending...' : 'Send message'}</span>
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}