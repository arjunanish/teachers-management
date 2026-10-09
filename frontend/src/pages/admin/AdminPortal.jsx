import React, { useState, useEffect } from 'react';
import { 
  ShieldCheck, 
  UserCheck, 
  UserX, 
  Loader2, 
  RefreshCw, 
  AlertCircle,
  Building2,
  Calendar,
  Mail,
  User
} from 'lucide-react';
import { adminService } from '../../api/adminService';

export default function AdminPortal() {
  const [principals, setPrincipals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const loadPendingPrincipals = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });
      const data = await adminService.getPendingPrincipals();
      setPrincipals(data);
    } catch (err) {
      console.error('Failed to load pending principals:', err);
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to fetch pending principal requests. Ensure you are logged in as ADMIN.'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPendingPrincipals();
  }, []);

  const handleApprove = async (pk, username) => {
    try {
      setActionId(pk);
      await adminService.approvePrincipal(pk);
      setFeedback({
        type: 'success',
        message: `Principal account '${username}' approved successfully. They can now log in.`
      });
      setPrincipals(prev => prev.filter(p => p.id !== pk));
    } catch (err) {
      console.error('Approval failed:', err);
      setFeedback({
        type: 'error',
        message: err.response?.data?.message || err.response?.data?.detail || 'Approval request failed.'
      });
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (pk, username) => {
    const reason = prompt(`Enter rejection reason for '${username}':`, 'Credentials could not be verified.');
    if (!reason) return;

    try {
      setActionId(pk);
      await adminService.rejectPrincipal(pk, reason);
      setFeedback({
        type: 'success',
        message: `Principal account '${username}' rejected.`
      });
      setPrincipals(prev => prev.filter(p => p.id !== pk));
    } catch (err) {
      console.error('Rejection failed:', err);
      setFeedback({
        type: 'error',
        message: err.response?.data?.message || err.response?.data?.detail || 'Rejection request failed.'
      });
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto p-4 sm:p-6 space-y-5 animate-fadeIn pb-12">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
            ADMINISTRATIVE CONSOLE
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Institutional Admin Portal
          </h1>
          <p className="text-xs text-slate-500 font-medium">
            Review candidate College Principal registrations and grant institutional access.
          </p>
        </div>

        <button
          type="button"
          onClick={loadPendingPrincipals}
          disabled={loading}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 transition shadow-2xs self-start sm:self-auto disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Alerts */}
      {feedback.message && (
        <div className={`p-3.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
          feedback.type === 'error'
            ? 'bg-rose-50 text-rose-800 border-rose-200'
            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
        }`}>
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Main Table Panel */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Pending Principal Registrations
            </h2>
            <p className="text-[11px] text-slate-400">
              Candidates awaiting Admin verification
            </p>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-100">
            {principals.length} pending
          </span>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center items-center text-slate-400 gap-2 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Loading registration requests...</span>
          </div>
        ) : principals.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs space-y-1">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-semibold text-slate-600">No pending Principal accounts</p>
            <p className="text-[11px]">Any new registrations via <span className="font-mono text-slate-500">/api/v1/auth/register/principal/</span> will appear here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs table-auto">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                  <th className="pb-2.5">Candidate Name</th>
                  <th className="pb-2.5">Username</th>
                  <th className="pb-2.5">Email</th>
                  <th className="pb-2.5">Registered On</th>
                  <th className="pb-2.5 text-right pr-2">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {principals.map((p) => {
                  const candidateName = p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-3 font-bold text-slate-900">
                        {candidateName}
                      </td>
                      <td className="py-3 font-mono text-slate-600 text-[11px]">
                        {p.username}
                      </td>
                      <td className="py-3 text-slate-600 text-[11px]">
                        {p.email}
                      </td>
                      <td className="py-3 text-slate-400 text-[11px]">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : 'Recent'}
                      </td>
                      <td className="py-3 text-right pr-2 space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={actionId === p.id}
                          onClick={() => handleReject(p.id, p.username)}
                          className="px-2.5 py-1 bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg text-[11px] font-bold disabled:opacity-50 transition"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={actionId === p.id}
                          onClick={() => handleApprove(p.id, p.username)}
                          className="px-3 py-1 bg-[#128073] hover:bg-[#0d695e] text-white rounded-lg text-[11px] font-bold shadow-2xs disabled:opacity-50 inline-flex items-center gap-1 transition"
                        >
                          {actionId === p.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <UserCheck className="w-3 h-3" />
                          )}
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

    </div>
  );
}