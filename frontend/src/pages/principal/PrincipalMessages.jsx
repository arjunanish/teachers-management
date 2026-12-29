import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Building2,
  Users,
  Search,
  Send,
  Paperclip,
  RefreshCw,
  AlertCircle,
  Loader2,
  MessageSquare,
  Mail,
} from 'lucide-react';
import principalService from '../../api/principalService';

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

const normalizeLevel = (val) => {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
};

const inferDeptLevel = (dept) => {
  const explicit = normalizeLevel(
    dept?.academic_level || dept?.level || dept?.track || dept?.programme_level
  );
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
};

export default function PrincipalMessages() {
  const [academicLevel, setAcademicLevel] = useState('UG'); // 'UG' | 'PG'
  const [allDepartments, setAllDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [selectedFacultyFilterId, setSelectedFacultyFilterId] = useState('ALL');
  const [facultyList, setFacultyList] = useState([]);
  const [activeFacultyId, setActiveFacultyId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [listMode, setListMode] = useState('FACULTY'); // 'FACULTY' | 'CONVERSATIONS'
  const [draftText, setDraftText] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');

  const dirSeqRef = useRef(0);
  const threadSeqRef = useRef(0);
  const deptLevelMapRef = useRef(new Map());

  const departments = useMemo(
    () => allDepartments.filter((d) => inferDeptLevel(d) === academicLevel),
    [allDepartments, academicLevel]
  );

  const fetchDirectory = useCallback(async () => {
    const seq = ++dirSeqRef.current;
    try {
      setLoading(true);
      setError('');
      const params = { academic_level: academicLevel };
      if (selectedDeptId) params.department_id = selectedDeptId;

      const res = await principalService.getMessagingDirectory(params);
      if (seq !== dirSeqRef.current) return;

      const depts = Array.isArray(res?.departments) ? res.departments : [];
      const facs = Array.isArray(res?.faculty) ? res.faculty : [];

      const nextMap = new Map();
      depts.forEach((d) => {
        if (d?.id !== undefined && d?.id !== null) {
          nextMap.set(String(d.id), inferDeptLevel(d));
        }
      });
      deptLevelMapRef.current = nextMap;

      setAllDepartments(depts);

      const scopedFacs = facs.filter((f) => {
        const fLvl =
          normalizeLevel(f?.academic_level || f?.level || f?.programme_level) ||
          (f?.department_id
            ? nextMap.get(String(f.department_id))
            : null);
        return !fLvl || fLvl === academicLevel;
      });

      setFacultyList(scopedFacs);

      setSelectedFacultyFilterId((prev) => {
        if (prev === 'ALL') return 'ALL';
        return scopedFacs.some((f) => String(f.id) === String(prev)) ? prev : 'ALL';
      });

      setActiveFacultyId((prev) => {
        if (prev && scopedFacs.some((f) => String(f.id) === String(prev))) return prev;
        return scopedFacs[0]?.id || null;
      });
    } catch (err) {
      if (seq !== dirSeqRef.current) return;
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load department faculty directory.'
      );
      setFacultyList([]);
    } finally {
      if (seq === dirSeqRef.current) setLoading(false);
    }
  }, [academicLevel, selectedDeptId]);

  const fetchThread = useCallback(async () => {
    if (!activeFacultyId) {
      setMessages([]);
      return;
    }
    const seq = ++threadSeqRef.current;
    try {
      setLoadingThread(true);
      const res = await principalService.getMessagingThread(activeFacultyId, {
        academic_level: academicLevel,
      });
      if (seq !== threadSeqRef.current) return;
      setMessages(Array.isArray(res?.messages) ? res.messages : []);
      setFacultyList((prev) =>
        prev.map((f) => (f.id === activeFacultyId ? { ...f, unread_count: 0 } : f))
      );
    } catch {
      if (seq !== threadSeqRef.current) return;
      setMessages([]);
    } finally {
      if (seq === threadSeqRef.current) setLoadingThread(false);
    }
  }, [activeFacultyId, academicLevel]);

  useEffect(() => {
    fetchDirectory();
  }, [fetchDirectory]);

  useEffect(() => {
    fetchThread();
  }, [fetchThread]);

  const handleSwitchLevel = (nextLevel) => {
    if (nextLevel === academicLevel) return;
    setAcademicLevel(nextLevel);
    setSelectedDeptId('');
    setSelectedFacultyFilterId('ALL');
    setActiveFacultyId(null);
    setMessages([]);
    setSendError('');
  };

  const visibleFaculty = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyList.filter((f) => {
      if (
        selectedFacultyFilterId !== 'ALL' &&
        String(f.id) !== String(selectedFacultyFilterId)
      ) {
        return false;
      }
      if (listMode === 'CONVERSATIONS' && !f.has_conversation) {
        return false;
      }
      if (!q) return true;
      const hay = `${f.name || ''} ${f.email || ''} ${f.department_name || ''} ${
        f.role_label || ''
      } ${f.employee_id || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [facultyList, selectedFacultyFilterId, listMode, searchQuery]);

  const activeFaculty = useMemo(
    () => facultyList.find((f) => String(f.id) === String(activeFacultyId)) || null,
    [facultyList, activeFacultyId]
  );

  const handleFacultyDropdownChange = (nextId) => {
    setSelectedFacultyFilterId(nextId);
    if (nextId !== 'ALL') {
      setActiveFacultyId(nextId);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!activeFacultyId || (!draftText.trim() && !attachmentFile)) return;
    try {
      setSending(true);
      setSendError('');
      const res = await principalService.sendFacultyMessage({
        faculty_id: activeFacultyId,
        academic_level: academicLevel,
        department_id: activeFaculty?.department_id || selectedDeptId || undefined,
        message: draftText.trim(),
        attachment: attachmentFile || undefined,
      });

      const appended = res?.message_item;
      if (appended) {
        setMessages((prev) => [...prev, appended]);
        setFacultyList((prev) =>
          prev.map((f) =>
            f.id === activeFacultyId
              ? {
                  ...f,
                  has_conversation: true,
                  last_message_preview: appended.body || appended.attachment_name,
                  last_message_time: appended.timestamp_label,
                }
              : f
          )
        );
      }
      setDraftText('');
      setAttachmentFile(null);
    } catch (err) {
      setSendError(
        err?.response?.data?.detail || err?.message || 'Failed to send message.'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Header + Level, Department & Faculty Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
              PRINCIPAL COMMUNICATION
            </p>
            <span className="px-2 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider">
              Principal Direct Messages
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            Messages
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            {academicLevel === 'PG'
              ? 'Select a PG department and faculty member or HOD to view and send direct messages (MCA, MBA, MSW, MCom).'
              : 'Select a UG department and faculty member or HOD to view and send direct messages.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* UG / PG Switcher */}
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            {[
              { id: 'UG', label: 'UG (FYUGP)' },
              { id: 'PG', label: 'PG (Postgraduate)' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSwitchLevel(tab.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  academicLevel === tab.id
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Department Selector */}
          <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs">
            <Building2 className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <select
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setSelectedFacultyFilterId('ALL');
              }}
              aria-label="Filter by department"
              className="bg-transparent font-bold text-slate-800 outline-none cursor-pointer max-w-[190px]"
            >
              <option value="">All {academicLevel} Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>

          {/* Faculty Selector */}
          <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs">
            <Users className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <select
              value={selectedFacultyFilterId}
              onChange={(e) => handleFacultyDropdownChange(e.target.value)}
              aria-label="Filter by faculty"
              className="bg-transparent font-bold text-slate-800 outline-none cursor-pointer max-w-[200px]"
            >
              <option value="ALL">
                All {academicLevel} Faculty ({facultyList.length})
              </option>
              {facultyList.map((f) => (
                <option key={f.id} value={String(f.id)}>
                  {f.name} · {f.role_label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={fetchDirectory}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3 text-rose-700 text-xs font-semibold">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={fetchDirectory}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && facultyList.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <p className="text-xs text-slate-500">Loading {academicLevel} faculty directory...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Panel: Filtered Faculty Directory */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-black text-slate-900">
                Faculty &amp; HOD Messages ({academicLevel})
              </h2>
              <span className="text-[10.5px] font-semibold text-slate-400">
                {facultyList.length} active
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${academicLevel} faculty & HODs...`}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#085447]"
              />
            </div>

            <div className="flex items-center gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => setListMode('FACULTY')}
                className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                  listMode === 'FACULTY'
                    ? 'bg-[#085447] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                Faculty ({facultyList.length})
              </button>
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
            </div>

            {visibleFaculty.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <MessageSquare className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">
                  No matching {academicLevel} faculty members
                </p>
                <p className="text-[11px] text-slate-400">
                  Try another department or switch back to the Faculty tab.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-0.5">
                {visibleFaculty.map((fac) => {
                  const isSelected = String(fac.id) === String(activeFacultyId);
                  return (
                    <button
                      key={fac.id}
                      type="button"
                      onClick={() => setActiveFacultyId(fac.id)}
                      className={`w-full text-left p-3 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                        isSelected
                          ? 'bg-[#EAF6F2] border-emerald-200'
                          : 'bg-white border-slate-100 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {fac.name}
                        </p>
                        <p className="text-[11px] font-semibold text-[#085447] truncate">
                          {[fac.role_label, fac.department_name || fac.department_code]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {fac.last_message_preview && (
                          <p className="text-xs text-slate-500 truncate">
                            {fac.last_message_preview}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {fac.last_message_time && (
                          <span className="text-[10px] text-slate-400">
                            {fac.last_message_time}
                          </span>
                        )}
                        {fac.unread_count > 0 && (
                          <span className="w-5 h-5 rounded-md bg-[#085447] text-white text-[10px] font-bold flex items-center justify-center">
                            {fac.unread_count}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Conversation Thread & Composer */}
          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between min-h-[520px] space-y-4">
            {!activeFaculty ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 gap-2">
                <MessageSquare className="w-8 h-8 text-slate-300" />
                <span>Select a {academicLevel} faculty member or HOD to start messaging.</span>
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  {/* Thread Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                        {activeFaculty.name}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {[
                          activeFaculty.role_label,
                          activeFaculty.department_name,
                          activeFaculty.employee_id ? `ID: ${activeFaculty.employee_id}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>

                    {activeFaculty.email && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EAF6F2] text-[#085447] text-[11px] font-semibold">
                        <Mail className="w-3 h-3" />
                        <span>{activeFaculty.email}</span>
                      </span>
                    )}
                  </div>

                  {/* Messages Feed */}
                  <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
                    {loadingThread ? (
                      <div className="py-10 flex justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
                      </div>
                    ) : messages.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-8">
                        No messages with {activeFaculty.name} yet. Send a message below.
                      </p>
                    ) : (
                      messages.map((msg) => {
                        const isPrincipal =
                          String(msg.sender_type || '').toUpperCase() === 'PRINCIPAL';
                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${
                              isPrincipal ? 'items-end' : 'items-start'
                            } space-y-1`}
                          >
                            <div
                              className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2 ${
                                isPrincipal
                                  ? 'bg-[#085447] text-white'
                                  : 'bg-[#EAF6F2] text-slate-800'
                              }`}
                            >
                              {msg.body && (
                                <p className="whitespace-pre-line">{msg.body}</p>
                              )}
                              {msg.attachment_url && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    principalService.downloadMessageAttachment(
                                      msg.id,
                                      msg.attachment_name || 'attachment'
                                    )
                                  }
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                    isPrincipal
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
                              {[msg.sender_name, msg.timestamp_label, msg.status_label]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Composer */}
                <form
                  onSubmit={handleSendMessage}
                  className="pt-3 border-t border-slate-100 space-y-2.5"
                >
                  {sendError && (
                    <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                      {sendError}
                    </p>
                  )}

                  <textarea
                    rows={2}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder={`Type your message to ${activeFaculty.name}...`}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F8FAF9] border border-slate-200 text-xs sm:text-sm text-slate-800 outline-none focus:border-[#085447]"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>{attachmentFile ? attachmentFile.name : 'Attach document'}</span>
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
      )}
    </div>
  );
}