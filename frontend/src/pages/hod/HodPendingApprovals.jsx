import React, { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  XCircle, 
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
  Phone
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodPendingApprovals() {
  const [approvals, setApprovals] = useState([]);
  const [deptCode, setDeptCode] = useState('');
  const [tempCode, setTempCode] = useState('');
  const [isEditingCode, setIsEditingCode] = useState(false);
  const [copied, setCopied] = useState(false);
  
  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // 1. Fetch current Department Registration Code & Pending Teachers List
  const fetchApprovalsAndCode = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });

      // Fetch pending teachers list from actual service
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

      // Fetch active Department Code from actual service
      try {
        const codeRes = await hodService.getDepartmentCode();
        const codeVal = typeof codeRes === 'string' 
          ? codeRes 
          : (codeRes?.code || codeRes?.data?.code || codeRes?.department_code || '');
        setDeptCode(codeVal);
        setTempCode(codeVal);
      } catch (err) {
        console.warn('Failed to load department code:', err);
      }

    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApprovalsAndCode();
  }, []);

  // 2. Save / Update Department Registration Code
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
        message: `Department Faculty Registration Code updated to "${cleanCode}". Share this with faculty to register.` 
      });
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        message: err.response?.data?.detail || err.message || 'Failed to update department code.' 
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

  // 3. Approve Teacher Registration
  const handleApprove = async (item) => {
    const teacherId = item.id || item.teacher_id;
    try {
      setActionLoadingId(teacherId);
      setFeedback({ type: '', message: '' });

      await hodService.approveTeacher(teacherId);

      setFeedback({ 
        type: 'success', 
        message: `Successfully approved ${item.name || item.full_name || 'faculty member'}. Account is now active!` 
      });
      await fetchApprovalsAndCode();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        message: err.response?.data?.detail || err.message || 'Failed to approve faculty registration.' 
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  // 4. Reject Teacher Registration
  const handleReject = async (item) => {
    const teacherId = item.id || item.teacher_id;
    const reason = window.prompt(`Enter rejection reason for ${item.name || 'this faculty member'}:`, 'Invalid department code');
    if (reason === null) return; // User cancelled

    try {
      setActionLoadingId(teacherId);
      setFeedback({ type: '', message: '' });

      await hodService.rejectTeacher(teacherId, reason);

      setFeedback({ 
        type: 'success', 
        message: `Registration for ${item.name || 'faculty'} has been rejected.` 
      });
      await fetchApprovalsAndCode();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        message: err.response?.data?.detail || err.message || 'Failed to reject faculty registration.' 
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 animate-fadeIn pb-12 font-sans text-slate-800">
      
      {/* TOP NAVBAR / HEADER WITH EDITABLE JOIN CODE */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-teal-700" /> Faculty Registration & Approvals
          </h2>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            Manage your department onboarding code and verify new faculty accounts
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
                onClick={() => { setIsEditingCode(false); setTempCode(deptCode); }}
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
                  <span className="text-[9px] font-bold text-teal-700 uppercase tracking-wider leading-none">Dept Join Code</span>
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
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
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
        <div className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2.5 border transition ${
          feedback.type === 'error' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'
        }`}>
          {feedback.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* PENDING APPLICATIONS TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
          <h4 className="text-sm font-black text-slate-900">
            Pending Faculty Applications ({approvals.length})
          </h4>
          <span className="text-xs text-slate-400 font-medium">
            Active Registration Code: <strong className="font-mono text-teal-800">{deptCode || 'None'}</strong>
          </span>
        </div>

        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-2 text-slate-400 text-xs">
            <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
            <span className="font-bold">Checking pending faculty applications...</span>
          </div>
        ) : approvals.length === 0 ? (
          <div className="py-16 text-center text-slate-400 text-xs flex flex-col items-center justify-center space-y-2">
            <ShieldCheck className="w-10 h-10 text-slate-300" />
            <p className="font-bold text-slate-700 text-sm">No pending faculty applications!</p>
            <p className="text-slate-400 max-w-sm">
              Any faculty member who enters your department code <strong className="font-mono text-slate-700">{deptCode || 'BCA112'}</strong> during registration will show up here for your verification and approval.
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
                        <div className="font-bold text-slate-900">{item.name || item.full_name || item.user?.get_full_name || 'Faculty Member'}</div>
                        <div className="text-[10px] text-slate-400 font-mono">@{item.username || item.user?.username}</div>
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

    </div>
  );
}