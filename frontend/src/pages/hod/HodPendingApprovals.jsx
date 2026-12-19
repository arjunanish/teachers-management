import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { subjectTeacherService } from '../../api/subjectTeacher';
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  AlertCircle,
  KeyRound,
  Save,
  Mail,
  UserCheck,
  ShieldCheck,
  Building,
  Edit2,
  Copy,
  Check,
  Phone,
  Calendar,
  ArrowRight,
  FileText,
  Bell,
  X,
} from 'lucide-react';
import { hodService } from '../../api/hodService';
import { useResolvedReadOnly } from '../../context/HodStreamContext';

export default function HodPendingApprovals({
  department = null,
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  onNavigateSection = null,
}) {
  const isPrincipalMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const navigate = useNavigate();

  const [approvals, setApprovals] = useState([]);
  const [crossDeptRequests, setCrossDeptRequests] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);

  // 'NONE' means only the 3 cards are shown initially; clicking a card opens its section
  const [selectedCard, setSelectedCard] = useState('NONE'); // 'NONE' | 'LEAVES' | 'CROSS_DEPT' | 'REGISTRATION'

  const [deptCode, setDeptCode] = useState('');
  const [tempCode, setTempCode] = useState('');
  const [isEditingCode, setIsEditingCode] = useState(false);
  const [copied, setCopied] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Pop-up notification banner when new items arrive
  const [incomingPopup, setIncomingPopup] = useState(null);
  const hasInitialLoadRef = useRef(false);
  const prevCountsRef = useRef({ leaves: 0, cross: 0, reg: 0 });

  const triggerIncomingPopup = (title, detail) => {
    setIncomingPopup({ title, detail });
  };

  const fetchApprovalsAndCode = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });

      let leavesArr = [];
      let teachersArr = [];
      let crossArr = [];

      try {
        const leavesRes = isPrincipalMode
          ? await subjectTeacherService.getPrincipalLeaveRequests('PENDING')
          : await subjectTeacherService.getHodLeaveRequests('PENDING');
        leavesArr = Array.isArray(leavesRes) ? leavesRes : [];
        setLeaveRequests(leavesArr);
      } catch (err) {
        console.warn('Failed to load pending faculty leave requests:', err);
        setLeaveRequests([]);
      }

      try {
        const teachersRes = await hodService.getPendingTeachers();
        teachersArr = Array.isArray(teachersRes)
          ? teachersRes
          : teachersRes?.data || teachersRes?.results || [];
        setApprovals(teachersArr);
      } catch (err) {
        console.warn('Failed to load pending teachers list:', err);
        setApprovals([]);
      }

      try {
        const crossRes = await hodService.getCrossDeptFacultyRequests();
        crossArr = Array.isArray(crossRes)
          ? crossRes
          : crossRes?.data || crossRes?.results || [];
        setCrossDeptRequests(crossArr);
      } catch (err) {
        console.warn('Failed to load cross-department requests:', err);
        setCrossDeptRequests([]);
      }

      // Detect newly arrived requests after initial load and show pop-up notification
      if (!hasInitialLoadRef.current) {
        hasInitialLoadRef.current = true;
        prevCountsRef.current = {
          leaves: leavesArr.length,
          cross: crossArr.length,
          reg: teachersArr.length,
        };
      } else {
        const addedLeaves = Math.max(0, leavesArr.length - prevCountsRef.current.leaves);
        const addedCross = Math.max(0, crossArr.length - prevCountsRef.current.cross);
        const addedReg = Math.max(0, teachersArr.length - prevCountsRef.current.reg);

        prevCountsRef.current = {
          leaves: leavesArr.length,
          cross: crossArr.length,
          reg: teachersArr.length,
        };

        if (addedLeaves > 0 || addedCross > 0 || addedReg > 0) {
          const parts = [];
          if (addedLeaves > 0) parts.push(`${addedLeaves} new Leave Request(s)`);
          if (addedCross > 0) parts.push(`${addedCross} new Cross-Department Request(s)`);
          if (addedReg > 0) parts.push(`${addedReg} new Faculty Onboarding Request(s)`);
          triggerIncomingPopup('New Pending Approval Received', parts.join(' · '));
        }
      }

      if (!isPrincipalMode) {
        try {
          const codeRes = await hodService.getDepartmentCode();
          const codeVal =
            typeof codeRes === 'string'
              ? codeRes
              : codeRes?.code || codeRes?.data?.code || codeRes?.department_code || '';
          setDeptCode(codeVal);
          setTempCode(codeVal);
        } catch (err) {
          console.warn('Failed to load department code:', err);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApprovalsAndCode();

    const onApprovalsChanged = () => {
      fetchApprovalsAndCode();
    };
    window.addEventListener('pending-approvals-changed', onApprovalsChanged);

    // Light periodic check for incoming requests while page is open
    const intervalId = setInterval(() => {
      fetchApprovalsAndCode();
    }, 30000);

    return () => {
      window.removeEventListener('pending-approvals-changed', onApprovalsChanged);
      clearInterval(intervalId);
    };
  }, []);

  const handleApproveLeave = async (lr) => {
    try {
      setActionLoadingId(`leave-${lr.id}`);
      setFeedback({ type: '', message: '' });
      if (isPrincipalMode) {
        await subjectTeacherService.principalReviewLeave(lr.id, 'APPROVED');
        window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
        setFeedback({
          type: 'success',
          message: `Approved leave request for ${lr.requester_name || 'faculty'}.`,
        });
        await fetchApprovalsAndCode();
        return;
      }
      await subjectTeacherService.hodReviewLeave(lr.id, 'APPROVED');
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      navigate(`/hod/faculty/leave?leaveId=${lr.id}`);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to approve leave request.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRejectLeave = async (lr) => {
    try {
      setActionLoadingId(`leave-${lr.id}`);
      setFeedback({ type: '', message: '' });
      if (isPrincipalMode) {
        await subjectTeacherService.principalReviewLeave(lr.id, 'REJECTED');
        window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
        setFeedback({
          type: 'success',
          message: `Rejected leave request for ${lr.requester_name || 'faculty'}.`,
        });
        await fetchApprovalsAndCode();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to reject leave request.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSaveDeptCode = async (e) => {
    if (e) e.preventDefault();
    if (!tempCode.trim()) {
      setFeedback({ type: 'error', message: 'Please enter a valid code (e.g. BCA112).' });
      return;
    }

    try {
      setSavingCode(true);
      setFeedback({ type: '', message: '' });

      const cleanCode = tempCode.trim().toUpperCase();
      await hodService.updateDepartmentCode(cleanCode);

      setDeptCode(cleanCode);
      setIsEditingCode(false);
      setFeedback({
        type: 'success',
        message: `Department Faculty Registration Code updated to "${cleanCode}". Share this with faculty to register.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to update department code.',
      });
    } finally {
      setSavingCode(false);
    }
  };

  const handleCopyCode = () => {
    if (!deptCode) return;
    navigator.clipboard.writeText(deptCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApprove = async (item) => {
    const teacherId = item.id || item.teacher_id;
    try {
      setActionLoadingId(teacherId);
      setFeedback({ type: '', message: '' });

      await hodService.approveTeacher(teacherId);

      setFeedback({
        type: 'success',
        message: `Successfully approved ${item.name || item.full_name || 'faculty member'}. Account is now active!`,
      });
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await fetchApprovalsAndCode();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to approve faculty registration.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleReject = async (item) => {
    const teacherId = item.id || item.teacher_id;
    const reason = window.prompt(
      `Enter rejection reason for ${item.name || 'this faculty member'}:`,
      'Invalid department code'
    );
    if (reason === null) return;

    try {
      setActionLoadingId(teacherId);
      setFeedback({ type: '', message: '' });

      await hodService.rejectTeacher(teacherId, reason);

      setFeedback({
        type: 'success',
        message: `Registration for ${item.name || 'faculty'} has been rejected.`,
      });
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await fetchApprovalsAndCode();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to reject faculty registration.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleActionCrossDept = async (item, action) => {
    const targetId = item?.assignment_id ?? item;
    const typeKey = item?.type_key || null;
    try {
      setActionLoadingId(`cross-${item?.id || targetId}`);
      setFeedback({ type: '', message: '' });

      const res = await hodService.actionCrossDeptFacultyRequest(targetId, action, typeKey);
      const conflicts = Array.isArray(res?.slot_conflicts) ? res.slot_conflicts : [];

      setFeedback({
        type: conflicts.length > 0 ? 'error' : 'success',
        message:
          conflicts.length > 0
            ? `${res?.message || 'Approved'}, but some proposed timetable slots remain inactive due to conflicts: ${conflicts.join('; ')}`
            : res?.message ||
              (action === 'APPROVE'
                ? 'Cross-department faculty allocation approved and activated successfully.'
                : 'Cross-department faculty allocation declined.'),
      });
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await fetchApprovalsAndCode();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || err.message || 'Failed to action cross-department allocation.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const totalPending = leaveRequests.length + approvals.length + crossDeptRequests.length;

  const approvalCards = [
    {
      id: 'LEAVES',
      title: 'Faculty Leave Requests',
      subtitle: isPrincipalMode
        ? 'HOD-approved leaves awaiting Principal review'
        : 'Leave applications & period substitutions',
      count: leaveRequests.length,
      icon: Calendar,
      badgeClass:
        leaveRequests.length > 0
          ? 'bg-amber-100 text-amber-900 border-amber-200'
          : 'bg-slate-100 text-slate-600 border-slate-200',
      iconWrapClass: 'bg-teal-50 text-teal-700',
    },
    {
      id: 'CROSS_DEPT',
      title: 'Cross-Department Requests',
      subtitle: 'External department faculty allocations',
      count: crossDeptRequests.length,
      icon: Building,
      badgeClass:
        crossDeptRequests.length > 0
          ? 'bg-purple-100 text-purple-900 border-purple-200'
          : 'bg-slate-100 text-slate-600 border-slate-200',
      iconWrapClass: 'bg-purple-50 text-purple-700',
    },
    {
      id: 'REGISTRATION',
      title: 'Faculty Onboarding',
      subtitle: 'New faculty registrations awaiting approval',
      count: approvals.length,
      icon: UserCheck,
      badgeClass:
        approvals.length > 0
          ? 'bg-emerald-100 text-emerald-900 border-emerald-200'
          : 'bg-slate-100 text-slate-600 border-slate-200',
      iconWrapClass: 'bg-emerald-50 text-emerald-700',
    },
  ];

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 animate-fadeIn pb-12 font-sans text-slate-800 relative">
      {/* POP-UP NOTIFICATION WHEN NEW REQUEST / NOTIFICATION ARRIVES */}
      {incomingPopup && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm w-full bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border border-teal-500/40 animate-fadeIn">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-xl bg-teal-500/20 text-teal-300 shrink-0 mt-0.5">
                <Bell className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-black tracking-wide text-teal-200">
                  {incomingPopup.title}
                </p>
                <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                  {incomingPopup.detail}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIncomingPopup(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* TOP NAVBAR / HEADER WITH EDITABLE JOIN CODE */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-teal-700" /> Faculty Approvals Center
            {totalPending > 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                {totalPending} pending
              </span>
            )}
          </h2>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            {isPrincipalMode
              ? 'Approve or reject HOD-approved faculty leaves. Faculty onboarding and cross-department requests are shown read-only (HOD action required).'
              : 'Select a card below to view and action leave requests, cross-department requests, or faculty onboarding'}
          </p>
        </div>

        {/* HOD CODE CONTROLLER (Hidden in Principal View-Only mode) */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!isPrincipalMode && (isEditingCode ? (
            <form onSubmit={handleSaveDeptCode} className="flex items-center gap-1.5">
              <div className="relative">
                <input
                  type="text"
                  autoFocus
                  value={tempCode}
                  onChange={(e) => setTempCode(e.target.value.toUpperCase())}
                  placeholder="e.g. BCA112"
                  className="pl-8 pr-3 py-1.5 bg-slate-50 border border-teal-500 rounded-xl text-xs font-mono font-black text-teal-900 uppercase outline-none shadow-xs w-36"
                />
                <KeyRound className="w-3.5 h-3.5 text-teal-700 absolute left-2.5 top-2.5 pointer-events-none" />
              </div>
              <button
                type="submit"
                disabled={savingCode}
                className="px-3 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {savingCode ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEditingCode(false);
                  setTempCode(deptCode);
                }}
                className="px-2.5 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              <div
                onClick={() => setIsEditingCode(true)}
                title="Click to edit department registration code"
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 cursor-pointer hover:bg-teal-100/70 transition shadow-2xs group"
              >
                <KeyRound className="w-4 h-4 text-teal-700" />
                <div className="flex flex-col text-left">
                  <span className="text-[9px] font-bold text-teal-700 uppercase tracking-wider leading-none">
                    Dept Join Code
                  </span>
                  <span className="font-mono text-xs font-black text-teal-950">
                    {deptCode || 'CLICK TO SET CODE'}
                  </span>
                </div>
                <Edit2 className="w-3.5 h-3.5 text-teal-600 group-hover:text-teal-900 ml-1" />
              </div>

              {deptCode && (
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Copy code to clipboard"
                  className="p-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl transition cursor-pointer shadow-2xs"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </button>
              )}
            </div>
          ))}

          <button
            onClick={fetchApprovalsAndCode}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback.message && (
        <div
          className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2.5 border transition ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* 3 APPROVAL CATEGORY CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {approvalCards.map((card) => {
          const Icon = card.icon;
          const isActive = selectedCard === card.id;

          return (
            <div
              key={card.id}
              onClick={() => setSelectedCard((prev) => (prev === card.id ? 'NONE' : card.id))}
              className={`rounded-2xl p-5 border transition-all cursor-pointer flex flex-col justify-between ${
                isActive
                  ? 'bg-teal-900 text-white border-teal-900 shadow-md ring-2 ring-teal-500/30'
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-800 shadow-2xs'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    isActive ? 'bg-teal-800 text-teal-200' : card.iconWrapClass
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-black border ${
                    isActive ? 'bg-teal-800 text-white border-teal-700' : card.badgeClass
                  }`}
                >
                  {card.count} Pending
                </span>
              </div>

              <div className="mt-4">
                <h3 className="text-sm font-black">{card.title}</h3>
                <p
                  className={`text-xs mt-1 ${
                    isActive ? 'text-teal-200' : 'text-slate-400'
                  }`}
                >
                  {card.subtitle}
                </p>
              </div>

              <div
                className={`mt-4 pt-3 border-t text-xs font-bold flex items-center justify-between ${
                  isActive ? 'border-teal-800 text-teal-100' : 'border-slate-100 text-teal-800'
                }`}
              >
                <span>{isActive ? 'Hide Details' : 'View Details'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* SELECTED CARD DETAILS VIEW */}
      {selectedCard === 'LEAVES' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4 animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-700" />
                Faculty Leave Requests ({leaveRequests.length})
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                {isPrincipalMode
                  ? 'HOD-approved faculty leave applications awaiting final Principal approval'
                  : 'Approve directly or open Leave Management to edit substitutions and view leave details'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!isPrincipalMode && (
                <button
                  type="button"
                  onClick={() => navigate('/hod/faculty/leave')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 hover:bg-teal-100 text-xs font-bold cursor-pointer"
                >
                  <span>Go to Leave Management</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedCard('NONE')}
                className="p-1.5 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center space-y-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
              <span className="font-bold">Checking faculty leave requests...</span>
            </div>
          ) : leaveRequests.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs flex flex-col items-center justify-center space-y-1.5">
              <ShieldCheck className="w-8 h-8 text-slate-300" />
              <p className="font-bold text-slate-700 text-sm">No pending faculty leave requests</p>
              <p className="text-slate-400 max-w-sm">
                Faculty leave applications will appear here and in Leave Management.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/60">
                    <th className="py-3 px-4">Faculty Member</th>
                    <th className="py-3 px-4">Leave Type</th>
                    <th className="py-3 px-4">Dates & Duration</th>
                    <th className="py-3 px-4">Substitutions</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4 text-right pr-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {leaveRequests.map((lr) => {
                    const isProcessing = actionLoadingId === `leave-${lr.id}`;
                    const subsCount = Array.isArray(lr.substitutes) ? lr.substitutes.length : 0;

                    return (
                      <tr
                        key={`leave-req-${lr.id}`}
                        onClick={() =>
                          isPrincipalMode
                            ? (typeof onNavigateSection === 'function' ? onNavigateSection('LEAVE_REQUEST') : null)
                            : navigate(`/hod/faculty/leave?leaveId=${lr.id}`)
                        }
                        className="hover:bg-teal-50/40 transition cursor-pointer"
                      >
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{lr.requester_name}</div>
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-teal-50 text-teal-900 font-bold border border-teal-200 text-xs">
                            {lr.leave_type_label || lr.leave_type}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div className="font-bold">
                            {lr.from_date} to {lr.to_date}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {lr.days} {lr.days === 1 ? 'day' : 'days'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {subsCount > 0 ? (
                            <div className="space-y-0.5">
                              {lr.substitutes.slice(0, 2).map((s) => (
                                <div key={s.id} className="text-[11px]">
                                  <span className="font-bold">P{s.period}:</span>{' '}
                                  <span>{s.teacher_name || 'Unassigned'}</span>
                                </div>
                              ))}
                              {subsCount > 2 && (
                                <div className="text-[10px] text-teal-700 font-bold">
                                  +{subsCount - 2} more period(s)
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">No classes affected</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs truncate" title={lr.reason}>
                          {lr.reason}
                        </td>
                        <td
                          className="py-3 px-4 text-right pr-4 space-x-2 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!isPrincipalMode && (
                            <button
                              type="button"
                              onClick={() => navigate(`/hod/faculty/leave?leaveId=${lr.id}`)}
                              className="px-3 py-1.5 border border-teal-200 bg-teal-50 text-teal-900 hover:bg-teal-100 rounded-xl text-xs font-bold transition cursor-pointer"
                            >
                              Manage / Substitute
                            </button>
                          )}
                          {isPrincipalMode && (
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleRejectLeave(lr)}
                              className="px-3 py-1.5 border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                            >
                              Reject
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handleApproveLeave(lr)}
                            className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40"
                          >
                            {isProcessing && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>Approve</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {selectedCard === 'CROSS_DEPT' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4 animate-fadeIn">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Building className="w-4 h-4 text-purple-700" />
                Cross-Department Teaching Requests ({crossDeptRequests.length})
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                External departments requesting faculty from your department to teach curriculum papers
              </p>
            </div>
            <div className="flex items-center gap-2">
              {crossDeptRequests.length > 0 && (
                <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-xl border border-purple-200">
                  Action Required
                </span>
              )}
              <button
                type="button"
                onClick={() => setSelectedCard('NONE')}
                className="p-1.5 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center space-y-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
              <span className="font-bold">Checking cross-department requests...</span>
            </div>
          ) : crossDeptRequests.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs flex flex-col items-center justify-center space-y-1.5">
              <ShieldCheck className="w-8 h-8 text-slate-300" />
              <p className="font-bold text-slate-700 text-sm">No pending cross-department requests</p>
              <p className="text-slate-400 max-w-sm">
                When other departments allocate teachers from your department, their requests will appear here for your review and approval.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/60">
                    <th className="py-3 px-4">Requested Faculty</th>
                    <th className="py-3 px-4">Requesting Department</th>
                    <th className="py-3 px-4">Class & Batch</th>
                    <th className="py-3 px-4">Assigned Paper</th>
                    <th className="py-3 px-4">Submitted On</th>
                    <th className="py-3 px-4 text-right pr-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {crossDeptRequests.map((item) => {
                    const isProcessing = actionLoadingId === `cross-${item.id || item.assignment_id}`;

                    return (
                      <tr key={`cross-req-${item.id || item.assignment_id}`} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{item.teacher_name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {item.employee_id ? `ID: ${item.employee_id} · ` : ''}
                            {item.teacher_email || ''}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-50 text-purple-900 font-bold border border-purple-200 text-xs">
                            <Building className="w-3.5 h-3.5 text-purple-700" />
                            {item.requesting_department}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div className="font-bold">{item.class_name}</div>
                          <div className="text-[10px] text-slate-400">{item.academic_batch}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            <span className="font-mono text-teal-800">{item.subject_code}</span>
                            <span>·</span>
                            <span>{item.subject_name}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
                            <span className="px-1.5 py-0.2 bg-slate-100 rounded text-slate-600 font-bold">
                              {item.paper_type || 'CORE'}
                            </span>
                            <span>{item.credits || 4} Credits</span>
                            {Number(item.pending_slots_count) > 0 && (
                              <span className="px-1.5 py-0.2 bg-amber-50 text-amber-800 border border-amber-200 rounded font-bold">
                                {item.pending_slots_count} Pending Slot(s): {(item.pending_slots || []).map((s) => `${s.day_of_week} P${s.period_number}`).join(', ')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-400 text-[11px]">{item.submitted_on || 'Recent'}</td>
                        <td className="py-3 px-4 text-right pr-4 space-x-2">
                          {isPrincipalMode ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                              Pending HOD Review
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => handleActionCrossDept(item, 'REJECT')}
                                className="px-3 py-1.5 border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                              >
                                Decline
                              </button>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => handleActionCrossDept(item, 'APPROVE')}
                                className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40"
                              >
                                {isProcessing && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>
                                  {item.type_key === 'CROSS_DEPT_SUBSTITUTION'
                                    ? 'Approve Substitution'
                                    : 'Approve Allocation'}
                                </span>
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {selectedCard === 'REGISTRATION' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4 animate-fadeIn">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-teal-700" />
                Pending Faculty Onboarding ({approvals.length})
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                New faculty accounts registered using your department code awaiting identity verification
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400 font-medium">
                Active Registration Code: <strong className="font-mono text-teal-800">{deptCode || 'None'}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedCard('NONE')}
                className="p-1.5 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center space-y-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
              <span className="font-bold">Checking pending faculty applications...</span>
            </div>
          ) : approvals.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs flex flex-col items-center justify-center space-y-1.5">
              <ShieldCheck className="w-8 h-8 text-slate-300" />
              <p className="font-bold text-slate-700 text-sm">No pending faculty applications!</p>
              <p className="text-slate-400 max-w-sm">
                Any faculty member who enters your department code{' '}
                <strong className="font-mono text-slate-700">{deptCode || 'BCA112'}</strong> during registration will show up here for your verification and approval.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/60">
                    <th className="py-3 px-4">Faculty Member</th>
                    <th className="py-3 px-4">Official Email</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4 text-center">Applied Code</th>
                    <th className="py-3 px-4">Registration Date</th>
                    <th className="py-3 px-4 text-right pr-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {approvals.map((item) => {
                    const itemId = item.id || item.teacher_id;
                    const isProcessing = actionLoadingId === itemId;

                    return (
                      <tr key={itemId} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">
                            {item.name || item.full_name || item.user?.get_full_name || 'Faculty Member'}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            @{item.username || item.user?.username}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div className="flex items-center gap-1.5 font-mono text-xs">
                            <Mail className="w-3.5 h-3.5 text-slate-400" />
                            <span>{item.email || item.user?.email || '—'}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 font-mono">
                          <div className="flex items-center gap-1 text-[11px]">
                            <Phone className="w-3 h-3 text-slate-400" />
                            <span>{item.phone_number || item.phone || '—'}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-teal-50 border border-teal-200 text-[#085447] font-mono text-xs font-bold">
                            <KeyRound className="w-3 h-3" />
                            {item.department_code || item.code || deptCode || 'MATCHED'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 text-[11px]">
                          {item.created_at ? new Date(item.created_at).toLocaleDateString() : 'Recent'}
                        </td>
                        <td className="py-3 px-4 text-right pr-4 space-x-2">
                          {isPrincipalMode ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                              Pending HOD Review
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => handleReject(item)}
                                className="px-3 py-1.5 border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => handleApprove(item)}
                                className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40"
                              >
                                {isProcessing && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>Approve & Activate</span>
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}