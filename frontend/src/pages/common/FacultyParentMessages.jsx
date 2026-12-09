import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  MessageSquare,
  Search,
  Send,
  Paperclip,
  RefreshCw,
  AlertCircle,
  Loader2,
  User,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import { parentService } from '../../api/parentService';
import principalService from '../../api/principalService';

export default function FacultyParentMessages({ roleLabel = 'Faculty' }) {
  const [channel, setChannel] = useState('PARENT'); // 'PARENT' | 'PRINCIPAL'

  // Parent Conversations State
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');

  // Principal Conversations State
  const [principalConvs, setPrincipalConvs] = useState([]);
  const [activePrincipalConvId, setActivePrincipalConvId] = useState(null);
  const [principalMsgs, setPrincipalMsgs] = useState([]);
  const [principalUnreadTotal, setPrincipalUnreadTotal] = useState(0);
  const [parentUnreadTotal, setParentUnreadTotal] = useState(0);

  const fetchAllConversations = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [parentRes, principalRes] = await Promise.all([
        parentService.getFacultyConversations(),
        principalService.getFacultyPrincipalConversations(),
      ]);

      const pList = Array.isArray(parentRes?.conversations) ? parentRes.conversations : [];
      setConversations(pList);
      setParentUnreadTotal(Number(parentRes?.unread_total || 0));
      setActiveConvId((prev) => {
        if (prev && pList.some((c) => c.id === prev)) return prev;
        return pList[0]?.id || null;
      });

      const prList = Array.isArray(principalRes?.conversations) ? principalRes.conversations : [];
      setPrincipalConvs(prList);
      setPrincipalUnreadTotal(Number(principalRes?.unread_total || 0));
      setActivePrincipalConvId((prev) => {
        if (prev && prList.some((c) => c.id === prev)) return prev;
        return prList[0]?.id || null;
      });
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load messages inbox.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchActiveMessages = useCallback(async () => {
    if (channel === 'PARENT') {
      if (!activeConvId) {
        setMessages([]);
        return;
      }
      try {
        setLoadingMsgs(true);
        const res = await parentService.getFacultyConversationMessages(activeConvId);
        setMessages(Array.isArray(res?.messages) ? res.messages : []);
        setConversations((prev) => {
          const target = prev.find((c) => c.id === activeConvId);
          if (target?.unread_count > 0) {
            setParentUnreadTotal((u) => Math.max(0, u - target.unread_count));
          }
          return prev.map((c) => (c.id === activeConvId ? { ...c, unread_count: 0 } : c));
        });
      } catch {
        setMessages([]);
      } finally {
        setLoadingMsgs(false);
      }
    } else {
      if (!activePrincipalConvId) {
        setPrincipalMsgs([]);
        return;
      }
      try {
        setLoadingMsgs(true);
        const res = await principalService.getFacultyPrincipalMessages(activePrincipalConvId);
        setPrincipalMsgs(Array.isArray(res?.messages) ? res.messages : []);
        setPrincipalConvs((prev) => {
          const target = prev.find((c) => c.id === activePrincipalConvId);
          if (target?.unread_count > 0) {
            setPrincipalUnreadTotal((u) => Math.max(0, u - target.unread_count));
          }
          return prev.map((c) => (c.id === activePrincipalConvId ? { ...c, unread_count: 0 } : c));
        });
      } catch {
        setPrincipalMsgs([]);
      } finally {
        setLoadingMsgs(false);
      }
    }
  }, [channel, activeConvId, activePrincipalConvId]);

  useEffect(() => {
    fetchAllConversations();
  }, [fetchAllConversations]);

  useEffect(() => {
    fetchActiveMessages();
  }, [fetchActiveMessages]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (channel === 'PARENT') {
      if (!q) return conversations;
      return conversations.filter((c) => {
        const hay = `${c.student_name || ''} ${c.admission_number || ''} ${
          c.parent_name || ''
        } ${c.subject_name || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }
    if (!q) return principalConvs;
    return principalConvs.filter((c) => {
      const hay = `${c.principal_name || ''} ${c.principal_email || ''} ${
        c.department_name || ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [channel, conversations, principalConvs, searchQuery]);

  const activeParentConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const activePrincipalConv = useMemo(
    () => principalConvs.find((c) => c.id === activePrincipalConvId) || null,
    [principalConvs, activePrincipalConvId]
  );

  const currentMessages = channel === 'PARENT' ? messages : principalMsgs;

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() && !attachmentFile) return;

    if (channel === 'PARENT') {
      if (!activeConvId) return;
      try {
        setSending(true);
        setSendError('');
        const res = await parentService.sendFacultyReply(activeConvId, {
          message: replyText.trim(),
          attachment: attachmentFile || undefined,
        });
        if (res?.message_item) {
          setMessages((prev) => [...prev, res.message_item]);
          setConversations((prev) =>
            prev.map((c) =>
              c.id === activeConvId
                ? {
                    ...c,
                    last_message_preview:
                      res.message_item.body || res.message_item.attachment_name,
                    last_message_time: res.message_item.timestamp_label,
                  }
                : c
            )
          );
        }
        setReplyText('');
        setAttachmentFile(null);
      } catch (err) {
        setSendError(
          err?.response?.data?.detail || err?.message || 'Failed to send reply.'
        );
      } finally {
        setSending(false);
      }
    } else {
      if (!activePrincipalConvId) return;
      try {
        setSending(true);
        setSendError('');
        const res = await principalService.sendFacultyPrincipalReply(activePrincipalConvId, {
          message: replyText.trim(),
          attachment: attachmentFile || undefined,
        });
        if (res?.message_item) {
          setPrincipalMsgs((prev) => [...prev, res.message_item]);
          setPrincipalConvs((prev) =>
            prev.map((c) =>
              c.id === activePrincipalConvId
                ? {
                    ...c,
                    last_message_preview:
                      res.message_item.body || res.message_item.attachment_name,
                    last_message_time: res.message_item.timestamp_label,
                  }
                : c
            )
          );
        }
        setReplyText('');
        setAttachmentFile(null);
      } catch (err) {
        setSendError(
          err?.response?.data?.detail || err?.message || 'Failed to send reply.'
        );
      } finally {
        setSending(false);
      }
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            {roleLabel} · COMMUNICATION INBOX
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            Messages
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Communicate directly with parents of your students and respond to Principal messages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setChannel('PARENT');
                setSendError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                channel === 'PARENT'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Parent Messages</span>
              {parentUnreadTotal > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/20">
                  {parentUnreadTotal}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setChannel('PRINCIPAL');
                setSendError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                channel === 'PRINCIPAL'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Principal Messages</span>
              {principalUnreadTotal > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/20">
                  {principalUnreadTotal}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={fetchAllConversations}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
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
            onClick={fetchAllConversations}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && conversations.length === 0 && principalConvs.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <p className="text-xs text-slate-500">Loading conversations...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Column: Conversation List */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  channel === 'PARENT' ? 'Search student or parent...' : 'Search Principal messages...'
                }
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#085447]"
              />
            </div>

            {filteredConversations.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <MessageSquare className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">
                  {channel === 'PARENT' ? 'No parent messages yet' : 'No Principal messages yet'}
                </p>
                <p className="text-[11px] text-slate-400">
                  {channel === 'PARENT'
                    ? 'Messages sent by parents to you will appear here.'
                    : 'Direct messages from the Principal will appear here.'}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-0.5">
                {filteredConversations.map((conv) => {
                  const selected =
                    channel === 'PARENT'
                      ? conv.id === activeConvId
                      : conv.id === activePrincipalConvId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() =>
                        channel === 'PARENT'
                          ? setActiveConvId(conv.id)
                          : setActivePrincipalConvId(conv.id)
                      }
                      className={`w-full text-left p-3 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                        selected
                          ? 'bg-[#EAF6F2] border-emerald-200'
                          : 'bg-white border-slate-100 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {channel === 'PARENT' ? conv.parent_name : conv.principal_name}
                        </p>
                        {channel === 'PARENT' ? (
                          <p className="text-[11px] font-semibold text-[#085447] truncate">
                            Student: {conv.student_name} ({conv.admission_number})
                          </p>
                        ) : (
                          <p className="text-[11px] font-semibold text-[#085447] truncate">
                            Office of the Principal{conv.department_name ? ` · ${conv.department_name}` : ''}
                          </p>
                        )}
                        {conv.subject_name && (
                          <p className="text-[10.5px] text-slate-500 truncate">
                            {conv.subject_name}
                          </p>
                        )}
                        {conv.last_message_preview && (
                          <p className="text-xs text-slate-500 truncate">
                            {conv.last_message_preview}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {conv.last_message_time && (
                          <span className="text-[10px] text-slate-400">
                            {conv.last_message_time}
                          </span>
                        )}
                        {conv.unread_count > 0 && (
                          <span className="w-5 h-5 rounded-md bg-[#085447] text-white text-[10px] font-bold flex items-center justify-center">
                            {conv.unread_count}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Column: Thread & Reply */}
          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between min-h-[500px] space-y-4">
            {(channel === 'PARENT' ? !activeParentConv : !activePrincipalConv) ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 gap-2">
                <MessageSquare className="w-8 h-8 text-slate-300" />
                <span>Select a conversation to view messages and reply.</span>
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  {/* Thread Header */}
                  {channel === 'PARENT' ? (
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-[#085447]" />
                          <h2 className="text-base font-extrabold text-slate-900">
                            {activeParentConv.parent_name}
                          </h2>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <GraduationCap className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            Parent of {activeParentConv.student_name} · {activeParentConv.admission_number}
                          </span>
                        </p>
                      </div>

                      <div className="text-right text-[11px] text-slate-500">
                        {activeParentConv.parent_email && <p>{activeParentConv.parent_email}</p>}
                        {activeParentConv.parent_phone && <p>{activeParentConv.parent_phone}</p>}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-[#085447]" />
                          <h2 className="text-base font-extrabold text-slate-900">
                            {activePrincipalConv.principal_name}
                          </h2>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Office of the Principal
                          {activePrincipalConv.department_name
                            ? ` · ${activePrincipalConv.department_name}`
                            : ''}
                        </p>
                      </div>

                      {activePrincipalConv.principal_email && (
                        <p className="text-[11px] text-slate-500">
                          {activePrincipalConv.principal_email}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Messages List */}
                  <div className="space-y-3 max-h-[310px] overflow-y-auto pr-1">
                    {loadingMsgs ? (
                      <div className="py-10 flex justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
                      </div>
                    ) : currentMessages.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-8">
                        No messages in this thread yet.
                      </p>
                    ) : (
                      currentMessages.map((msg) => {
                        const isFaculty =
                          String(msg.sender_type || '').toUpperCase() === 'FACULTY';
                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${
                              isFaculty ? 'items-end' : 'items-start'
                            } space-y-1`}
                          >
                            <div
                              className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2 ${
                                isFaculty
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
                                    channel === 'PARENT'
                                      ? parentService.downloadCommunicationAttachment(
                                          msg.id,
                                          msg.attachment_name || 'attachment'
                                        )
                                      : principalService.downloadMessageAttachment(
                                          msg.id,
                                          msg.attachment_name || 'attachment'
                                        )
                                  }
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                    isFaculty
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

                {/* Reply Composer */}
                <form
                  onSubmit={handleSendReply}
                  className="pt-3 border-t border-slate-100 space-y-2.5"
                >
                  {sendError && (
                    <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                      {sendError}
                    </p>
                  )}

                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={
                      channel === 'PARENT'
                        ? 'Write your reply to parent...'
                        : 'Write your reply to the Principal...'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F8FAF9] border border-slate-200 text-xs sm:text-sm text-slate-800 outline-none focus:border-[#085447]"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>
                        {attachmentFile ? attachmentFile.name : 'Attach document'}
                      </span>
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) =>
                          setAttachmentFile(e.target.files?.[0] || null)
                        }
                      />
                    </label>

                    <button
                      type="submit"
                      disabled={sending || (!replyText.trim() && !attachmentFile)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      <span>{sending ? 'Sending...' : 'Send Reply'}</span>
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
