import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodPendingApprovals() {
  const navigate = useNavigate();

  const [approvals, setApprovals] = useState([]);
  const [crossDeptRequests, setCrossDeptRequests] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [activeTab, setActiveTab] = useState('ALL'); // 'ALL' | 'LEAVES' | 'CROSS_DEPT' | 'REGISTRATION'
  const [deptCode, setDeptCode] = useState('');
  const [tempCode, setTempCode] = useState('');
  const [isEditingCode, setIsEditingCode] = useState(false);
  const [copied, setCopied] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const fetchApprovalsAndCode = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });

      try {
        const leavesRes = await subjectTeacherService.getHodLeaveRequests('PENDING');
        setLeaveRequests(Array.isArray(leavesRes) ? leavesRes : []);
      } catch (err) {
        console.warn('Failed to load pending faculty leave requests:', err);
        setLeaveRequests([]);
      }

      try {
        const teachersRes = await hodService.getPendingTeachers();
        const list = Array.isArray(teachersRes)
          ? teachersRes
          : teachersRes?.data || teachersRes?.results || [];
        setApprovals(list);
      } catch (err) {
        console.warn('Failed to load pending teachers list:', err);
        setApprovals([]);
      }

      try {
        const crossRes = await hodService.getCrossDeptFacultyRequests();
        const crossList = Array.isArray(crossRes)
          ? crossRes
          : crossRes?.data || crossRes?.results || [];
        setCrossDeptRequests(crossList);
      } catch (err) {
        console.warn('Failed to load cross-department requests:', err);
        setCrossDeptRequests([]);
      }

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
    } finally {
      setLoading(false);
    }
  };

  const handleApproveLeave = async (lr) => {
    try {
      setActionLoadingId(`leave-${lr.id}`);
      setFeedback({ type: '', message: '' });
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

  useEffect(() => {
    fetchApprovalsAndCode();
  }, []);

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

  const handleActionCrossDept = async (assignmentId, action) => {
    try {
      setActionLoadingId(`cross-${assignmentId}`);
      setFeedback({ type: '', message: '' });

      const res = await hodService.actionCrossDeptFacultyRequest(assignmentId, action);

      setFeedback({
        type: 'success',
        message:
          res?.message ||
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

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 animate-fadeIn pb-12 font-sans text-slate-800">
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
            Approve leave requests or open Leave Management to edit substitutions and view leave details
          </p>
        </div>

        {/* HOD CODE CONTROLLER */}
        <div className="flex flex-wrap items-center gap-2.5">
          {isEditingCode ? (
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
          )}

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

      {/* FILTER TABS */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('ALL')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'ALL'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span>All Requests</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/20">{totalPending}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('LEAVES')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'LEAVES'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Faculty Leave Requests</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              leaveRequests.length > 0 ? 'bg-amber-100 text-amber-900 font-black' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {leaveRequests.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('CROSS_DEPT')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'CROSS_DEPT'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Building className="w-3.5 h-3.5" />
          <span>Cross-Department Requests</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              crossDeptRequests.length > 0 ? 'bg-purple-100 text-purple-900 font-black' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {crossDeptRequests.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('REGISTRATION')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'REGISTRATION'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          <span>Faculty Onboarding</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              approvals.length > 0 ? 'bg-teal-100 text-teal-900 font-black' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {approvals.length}
          </span>
        </button>
      </div>

      {/* SECTION 0: FACULTY LEAVE REQUESTS */}
      {(activeTab === 'ALL' || activeTab === 'LEAVES') && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-700" />
                Faculty Leave Requests ({leaveRequests.length})
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Approve directly or open Leave Management to edit substitutions and view leave details
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/leave')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 hover:bg-teal-100 text-xs font-bold cursor-pointer"
            >
              <span>Go to Leave Management</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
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
                        onClick={() => navigate(`/hod/faculty/leave?leaveId=${lr.id}`)}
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
                          <button
                            type="button"
                            onClick={() => navigate(`/hod/faculty/leave?leaveId=${lr.id}`)}
                            className="px-3 py-1.5 border border-teal-200 bg-teal-50 text-teal-900 hover:bg-teal-100 rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            Manage / Substitute
                          </button>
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

      {/* SECTION 1: CROSS-DEPARTMENT ALLOCATION REQUESTS */}
      {(activeTab === 'ALL' || activeTab === 'CROSS_DEPT') && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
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
            {crossDeptRequests.length > 0 && (
              <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-xl border border-purple-200">
                Action Required
              </span>
            )}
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
                    const isProcessing = actionLoadingId === `cross-${item.assignment_id}`;

                    return (
                      <tr key={`cross-req-${item.assignment_id}`} className="hover:bg-slate-50/60 transition">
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
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handleActionCrossDept(item.assignment_id, 'REJECT')}
                            className="px-3 py-1.5 border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handleActionCrossDept(item.assignment_id, 'APPROVE')}
                            className="px-3.5 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40"
                          >
                            {isProcessing && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>Approve Allocation</span>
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

      {/* SECTION 2: PENDING FACULTY REGISTRATIONS */}
      {(activeTab === 'ALL' || activeTab === 'REGISTRATION') && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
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
            <span className="text-xs text-slate-400 font-medium">
              Active Registration Code: <strong className="font-mono text-teal-800">{deptCode || 'None'}</strong>
            </span>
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