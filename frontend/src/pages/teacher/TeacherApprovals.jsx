import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  FileText,
  Search,
  Filter,
  RefreshCw,
  Send,
  Loader2,
  X
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherApprovals() {
  const [data, setData] = useState(null);
  const [activeTab, setActiveTab] = useState('incoming'); // 'incoming' | 'outgoing'
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionModal, setActionModal] = useState({ open: false, item: null, decision: 'APPROVE' });
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const fetchApprovals = async () => {
    try {
      setLoading(true);
      const res = await teacherService.getPendingApprovals();
      setData(res);
    } catch (err) {
      console.error('Failed to load pending approvals:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApprovals();
  }, []);

  const handleOpenAction = (item, decision) => {
    setActionModal({ open: true, item, decision });
    setRemarks('');
  };

  const handleSubmitAction = async (e) => {
    e.preventDefault();
    if (!actionModal.item) return;

    try {
      setSubmitting(true);
      const res = await teacherService.actionApprovalRequest(actionModal.item.id, {
        decision: actionModal.decision,
        remarks: remarks
      });

      setFeedback({ type: 'success', text: res.message });
      setActionModal({ open: false, item: null, decision: 'APPROVE' });
      await fetchApprovals();
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.detail || 'Failed to process approval request.'
      });
    } finally {
      setSubmitting(false);
    }
  };

  const incomingList = data?.incoming_reviews || [];
  const outgoingList = data?.outgoing_tracking || [];

  const displayedList = activeTab === 'incoming' ? incomingList : outgoingList;
  const filteredList = displayedList.filter((item) => {
    const term = searchQuery.toLowerCase();
    return (
      (item.student_name && item.student_name.toLowerCase().includes(term)) ||
      (item.target_item && item.target_item.toLowerCase().includes(term)) ||
      (item.request_type && item.request_type.toLowerCase().includes(term)) ||
      (item.class_name && item.class_name.toLowerCase().includes(term))
    );
  });

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
            WORKFLOW & GOVERNANCE
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1.5">
            Pending Approvals
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Review student leave and attendance requests, and track your submitted assessment marks.
          </p>
        </div>

        <button
          onClick={fetchApprovals}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div
          onClick={() => setActiveTab('incoming')}
          className={`p-5 rounded-2xl border transition cursor-pointer flex justify-between items-center ${
            activeTab === 'incoming'
              ? 'bg-white border-teal-600 shadow-[0_1px_8px_rgba(0,0,0,0.04)]'
              : 'bg-slate-50/70 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">
              Cohort Leave Requests (Class Teacher)
            </span>
            <div className="text-2xl font-black text-slate-900">{data?.counts?.pending_reviews || 0}</div>
            <p className="text-[11px] text-slate-400 mt-1">
              {data?.is_class_teacher
                ? `Active for ${data.class_name}`
                : 'Not assigned as Class Teacher for an active class'}
            </p>
          </div>
          <Clock className="w-8 h-8 text-teal-600/30" />
        </div>

        <div
          onClick={() => setActiveTab('outgoing')}
          className={`p-5 rounded-2xl border transition cursor-pointer flex justify-between items-center ${
            activeTab === 'outgoing'
              ? 'bg-white border-teal-600 shadow-[0_1px_8px_rgba(0,0,0,0.04)]'
              : 'bg-slate-50/70 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">
              My Submissions Awaiting HOD
            </span>
            <div className="text-2xl font-black text-slate-900">{data?.counts?.outgoing_submissions || 0}</div>
            <p className="text-[11px] text-slate-400 mt-1">Assessment marks and attendance unlock requests</p>
          </div>
          <Send className="w-8 h-8 text-teal-600/30" />
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search requests..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
          />
        </div>
      </div>

      {/* Requests Table */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] overflow-hidden">
        {loading ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading pending requests...</div>
        ) : filteredList.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400">
            No pending approval items in this category.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                <tr>
                  <th className="py-3 px-4">Request Type</th>
                  <th className="py-3 px-4">Subject / Applicant</th>
                  <th className="py-3 px-4">Cohort</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredList.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/50 transition">
                    <td className="py-3.5 px-4 font-bold text-slate-800">{item.request_type}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900">{item.student_name || item.target_item}</div>
                      {item.roll_number && (
                        <div className="text-[11px] font-mono text-slate-400">Roll: {item.roll_number}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600">{item.class_name}</td>
                    <td className="py-3.5 px-4 text-slate-500 max-w-xs truncate">{item.description}</td>
                    <td className="py-3.5 px-4 text-center">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                        {item.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {item.can_action ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenAction(item, 'APPROVE')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenAction(item, 'REJECT')}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold transition cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 text-[11px] italic">Awaiting Sign-off</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Decision Modal */}
      {actionModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">
                {actionModal.decision === 'APPROVE' ? 'Approve Request' : 'Reject Request'}
              </h3>
              <button
                type="button"
                onClick={() => setActionModal({ open: false, item: null, decision: 'APPROVE' })}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAction} className="space-y-4 text-xs">
              <p className="text-slate-600">
                You are about to{' '}
                <strong className={actionModal.decision === 'APPROVE' ? 'text-emerald-700' : 'text-rose-700'}>
                  {actionModal.decision.toLowerCase()}
                </strong>{' '}
                the request from <strong>{actionModal.item?.student_name}</strong>.
              </p>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Remarks (Optional)</label>
                <textarea
                  rows="3"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Reason or instructions..."
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700"
                ></textarea>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setActionModal({ open: false, item: null, decision: 'APPROVE' })}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`px-4 py-2 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 ${
                    actionModal.decision === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm {actionModal.decision}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}