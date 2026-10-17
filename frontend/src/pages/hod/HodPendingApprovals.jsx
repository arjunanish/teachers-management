import React, { useState, useEffect, useMemo } from 'react';
import { 
  CheckSquare, 
  Search, 
  ChevronDown, 
  RotateCcw, 
  CheckCircle, 
  Clock, 
  AlertTriangle,
  UserCheck,
  Calendar,
  FileText,
  UserX,
  Loader2,
  AlertCircle,
  X,
  Mail,
  Building,
  Briefcase,
  Key,
  Copy,
  Check,
  Sparkles,
  Pencil,
  RefreshCw,
  Save
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodPendingApprovals() {
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [requests, setRequests] = useState([]);
  
  // Review Modal State
  const [reviewItem, setReviewItem] = useState(null);

  // Filters
  const [search, setSearch] = useState('');
  const [requestTypeFilter, setRequestTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [activeChip, setActiveChip] = useState('ALL');

  // Custom Department Code Generator States
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isEditingCode, setIsEditingCode] = useState(false);
  const [savingCode, setSavingCode] = useState(false);
  
  // Department prefix fallback (e.g. BCA)
  const defaultDept = useMemo(() => {
    const savedUser = JSON.parse(sessionStorage.getItem('user') || '{}');
    return savedUser.department_code || 'BCA';
  }, []);

  // Custom Code State: restores custom code if saved, otherwise defaults to department code
  const [customCode, setCustomCode] = useState(() => {
    return localStorage.getItem('hod_custom_verification_code') || 
           sessionStorage.getItem('hod_custom_verification_code') || 
           defaultDept;
  });

  const [inputCode, setInputCode] = useState(customCode);

  // Load real active department verification code from backend PostgreSQL on mount
  const loadDepartmentCode = async () => {
    try {
      const data = await hodService.getDepartmentCode();
      const activeCode = data?.code || data?.department_code;
      if (activeCode) {
        setCustomCode(activeCode);
        setInputCode(activeCode);
        localStorage.setItem('hod_custom_verification_code', activeCode);
        sessionStorage.setItem('hod_custom_verification_code', activeCode);
      }
    } catch (err) {
      console.warn('Could not fetch active department code from backend, falling back to local cache:', err);
    }
  };

  // Persist the custom code to Django backend and PostgreSQL database
  const handleSaveCustomCode = async () => {
    if (!inputCode.trim()) return;
    let cleanCode = inputCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanCode) return;

    try {
      setSavingCode(true);
      const data = await hodService.updateDepartmentCode(cleanCode);
      const savedCode = data?.code || cleanCode;

      setCustomCode(savedCode);
      setInputCode(savedCode);
      localStorage.setItem('hod_custom_verification_code', savedCode);
      sessionStorage.setItem('hod_custom_verification_code', savedCode);

      // Keep user object in sync so header badges update immediately
      const savedUser = JSON.parse(sessionStorage.getItem('user') || '{}');
      if (savedUser && typeof savedUser === 'object') {
        savedUser.department_code = savedCode;
        sessionStorage.setItem('user', JSON.stringify(savedUser));
      }

      setIsEditingCode(false);
      setFeedback({ type: 'success', text: `Verification code updated to "${savedCode}" in database.` });
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      console.error('Failed to update verification code:', err);
      const errorMsg = 
        err.response?.data?.code || 
        err.response?.data?.detail || 
        err.response?.data?.message || 
        'Failed to update verification code in backend.';
      setFeedback({ type: 'error', text: errorMsg });
    } finally {
      setSavingCode(false);
    }
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(customCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  // Generate random custom department code (e.g. BCA-492)
  const handleGenerateRandomCode = () => {
    const prefix = customCode.split('-')[0] || defaultDept;
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const generated = `${prefix}-${randomSuffix}`;
    setInputCode(generated);
  };

  // Load real pending approvals from Django backend
  const loadApprovals = async () => {
    try {
      setLoading(true);
      const res = await hodService.getPendingTeachers();
      const list = Array.isArray(res) ? res : res?.results || [];
      
      const mapped = list.map((item) => ({
        id: item.id,
        submitter_name: `${item.first_name || ''} ${item.last_name || ''}`.trim() || item.user?.email || 'Teacher Applicant',
        email: item.email || item.user?.email || 'Not provided',
        department_name: item.department?.name || item.department_code || item.department_name || defaultDept,
        employee_id: item.employee_id || `APP-${item.id}`,
        request_type: 'Teacher registration',
        type_key: 'TEACHER',
        submitted_date: item.created_at || new Date().toISOString(),
        status: item.account_status === 'ACTIVE' ? 'Approved' : 'New',
        status_label: item.account_status === 'ACTIVE' ? 'Approved' : 'New',
        raw: item,
      }));

      setRequests(mapped);
    } catch (err) {
      console.error('Error fetching backend approvals:', err);
      setFeedback({
        type: 'error',
        text: err.response?.data?.detail || 'Unable to load pending approvals from backend.'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadApprovals();
    loadDepartmentCode();
  }, []);

  const handleApprove = async (id) => {
    try {
      setActionLoading(id);
      setFeedback(null);
      await hodService.approveTeacher(id);

      setRequests((prev) => prev.filter((r) => r.id !== id));
      if (reviewItem?.id === id) setReviewItem(null);

      setFeedback({ type: 'success', text: 'Teacher registration approved successfully!' });
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      console.error('Approve error:', err);
      const errMsg = err.response?.data?.detail 
        || (err.response?.status === 403 ? 'You are not authorized to approve this request.' : 'Approval action failed.');
      setFeedback({ type: 'error', text: errMsg });
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (id, name) => {
    const reason = window.prompt(`Enter rejection reason for ${name}:`);
    if (!reason || !reason.trim()) return;

    try {
      setActionLoading(id);
      setFeedback(null);
      await hodService.rejectTeacher(id, reason.trim());

      setRequests((prev) => prev.filter((r) => r.id !== id));
      if (reviewItem?.id === id) setReviewItem(null);

      setFeedback({ type: 'success', text: `Applicant rejected: ${reason}` });
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      console.error('Reject error:', err);
      const errMsg = err.response?.data?.detail 
        || (err.response?.status === 403 ? 'You are not authorized to reject this request.' : 'Rejection action failed.');
      setFeedback({ type: 'error', text: errMsg });
    } finally {
      setActionLoading(null);
    }
  };

  const handleResetFilters = () => {
    setSearch('');
    setRequestTypeFilter('ALL');
    setStatusFilter('ALL');
    setActiveChip('ALL');
  };

  const filteredRequests = useMemo(() => {
    return requests.filter((item) => {
      const searchLower = search.toLowerCase();
      const matchSearch =
        item.submitter_name.toLowerCase().includes(searchLower) ||
        item.email.toLowerCase().includes(searchLower) ||
        item.department_name.toLowerCase().includes(searchLower);

      const matchType = requestTypeFilter === 'ALL' || item.type_key === requestTypeFilter;
      const matchStatus = statusFilter === 'ALL' || item.status.toLowerCase() === statusFilter.toLowerCase();
      const matchChip = activeChip === 'ALL' || item.type_key === activeChip;

      return matchSearch && matchType && matchStatus && matchChip;
    });
  }, [requests, search, requestTypeFilter, statusFilter, activeChip]);

  const pendingCount = requests.filter((r) => r.status !== 'Approved').length;
  const teacherCount = requests.filter((r) => r.type_key === 'TEACHER').length;

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 pb-16 animate-fadeIn">
      
      {/* 1. Page Header with Title and Verification Code Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Review Centre
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Pending approvals
          </h2>
        </div>

        <button
          type="button"
          onClick={() => {
            setInputCode(customCode);
            setIsEditingCode(false);
            setShowCodeModal(true);
          }}
          className="flex items-center gap-2 px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold transition shadow-xs self-start sm:self-auto"
        >
          <Key className="w-3.5 h-3.5 text-teal-700" />
          <span>Teacher Registration Code</span>
          <span className="px-1.5 py-0.5 rounded bg-teal-200/60 font-mono text-[10px] font-black">
            {customCode}
          </span>
        </button>
      </div>

      {feedback && (
        <div className={`p-3 rounded-xl text-xs font-bold transition-all ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {/* 2. Top Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 shrink-0">
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight">
              {pendingCount.toString().padStart(2, '0')}
            </h3>
            <p className="text-[11px] font-medium text-slate-400 mt-0.5">Awaiting review</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
            <CheckSquare className="w-4 h-4 stroke-[2.2]" />
          </div>
        </div>

        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight">
              {pendingCount > 0 ? (pendingCount > 3 ? '03' : `0${pendingCount}`) : '00'}
            </h3>
            <p className="text-[11px] font-medium text-slate-400 mt-0.5">Due today</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4 stroke-[2.2]" />
          </div>
        </div>

        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight">12</h3>
            <p className="text-[11px] font-medium text-slate-400 mt-0.5">Approved this week</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle className="w-4 h-4 stroke-[2.2]" />
          </div>
        </div>

        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight">00</h3>
            <p className="text-[11px] font-medium text-slate-400 mt-0.5">Returned for changes</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4 stroke-[2.2]" />
          </div>
        </div>
      </div>

      {/* 3. Search, Selectors & Filter Chips Row */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] space-y-3.5">
        <div className="flex flex-col lg:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search submitter or request"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8.5 pr-3 py-2 bg-slate-50/70 border border-slate-200/90 rounded-xl text-xs font-medium outline-none focus:border-teal-700 focus:bg-white transition"
            />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full lg:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <select
                value={requestTypeFilter}
                onChange={(e) => setRequestTypeFilter(e.target.value)}
                className="appearance-none w-full sm:w-auto pl-3 pr-8 py-2 bg-slate-50/70 border border-slate-200/90 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Request type · All</option>
                <option value="TEACHER">Teacher registration</option>
                <option value="ATTENDANCE">Attendance</option>
                <option value="MARKS">Marks & results</option>
                <option value="LEAVE">Leave request</option>
              </select>
              <ChevronDown className="w-3 h-3 text-slate-400 absolute right-2.5 top-3 pointer-events-none" />
            </div>

            <div className="relative flex-1 sm:flex-initial">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="appearance-none w-full sm:w-auto pl-3 pr-8 py-2 bg-slate-50/70 border border-slate-200/90 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Status · All</option>
                <option value="New">Status · New</option>
                <option value="Pending">Status · Pending</option>
                <option value="Approved">Status · Approved</option>
              </select>
              <ChevronDown className="w-3 h-3 text-slate-400 absolute right-2.5 top-3 pointer-events-none" />
            </div>

            <button
              onClick={handleResetFilters}
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 px-2 py-1.5 transition"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Quick Filter Pill Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-50 text-[11px]">
          <button
            onClick={() => setActiveChip('ALL')}
            className={`px-3 py-1 rounded-full font-bold transition flex items-center gap-1.5 ${
              activeChip === 'ALL'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ● All · {requests.length}
          </button>

          <button
            onClick={() => setActiveChip('TEACHER')}
            className={`px-3 py-1 rounded-full font-semibold transition flex items-center gap-1.5 ${
              activeChip === 'TEACHER'
                ? 'bg-teal-700 text-white font-bold shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ● Teacher registration · {teacherCount}
          </button>
        </div>
      </div>

      {/* 4. Approvals Data Table Card */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
        
        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Approval notifications</h3>
            <p className="text-[11px] text-slate-400 mt-0.5">Review request details before taking action</p>
          </div>

          <button 
            onClick={loadApprovals}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 transition"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" /> Refresh
          </button>
        </div>

        {/* Table Rows */}
        <div className="overflow-x-auto w-full">
          {loading ? (
            <div className="py-16 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              Loading real pending approvals...
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="py-16 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-2">
              <CheckCircle className="w-8 h-8 text-teal-600/40" />
              <p className="font-bold text-slate-700 text-sm">No pending approvals</p>
              <p className="text-[11px]">All submitted faculty registrations have been processed.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs min-w-[700px] table-auto">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2.5 px-2">Submitter</th>
                  <th className="py-2.5 px-2">Request Type</th>
                  <th className="py-2.5 px-2">Submitted</th>
                  <th className="py-2.5 px-2">Current Status</th>
                  <th className="py-2.5 px-2">Department</th>
                  <th className="py-2.5 px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredRequests.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="py-3 px-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                          <UserCheck className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 leading-snug truncate">{item.submitter_name}</p>
                          <p className="text-[10px] text-slate-400 truncate">{item.email}</p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-2 font-bold text-slate-800 whitespace-nowrap">
                      {item.request_type}
                    </td>

                    <td className="py-3 px-2 text-slate-500 whitespace-nowrap text-[11px]">
                      {new Date(item.submitted_date).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric'
                      })}
                    </td>

                    <td className="py-3 px-2 whitespace-nowrap">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-sky-50 text-sky-700 border-sky-200/80">
                        ● {item.status_label}
                      </span>
                    </td>

                    <td className="py-3 px-2 text-slate-600 text-[11px] truncate max-w-[200px]">
                      {item.department_name}
                    </td>

                    <td className="py-3 px-2 text-right whitespace-nowrap space-x-1.5">
                      <button
                        onClick={() => setReviewItem(item)}
                        className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold transition"
                      >
                        Review
                      </button>

                      <button
                        onClick={() => handleReject(item.id, item.submitter_name)}
                        disabled={actionLoading === item.id}
                        className="px-3 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-[11px] font-bold transition disabled:opacity-50"
                      >
                        Reject
                      </button>

                      <button
                        onClick={() => handleApprove(item.id)}
                        disabled={actionLoading === item.id}
                        className="px-3 py-1 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-lg text-[11px] font-bold shadow-sm shadow-[#107b70]/20 transition disabled:opacity-50"
                      >
                        {actionLoading === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" />
                        ) : (
                          'Approve'
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-400 font-medium">
          <span>
            Showing {filteredRequests.length} of {requests.length} requests
          </span>
        </div>

      </div>

      {/* 5. Review Detail Modal */}
      {reviewItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-sm">Review Applicant Details</h3>
              <button 
                onClick={() => setReviewItem(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl">
                <div className="w-10 h-10 rounded-full bg-teal-100 text-teal-800 font-black text-sm flex items-center justify-center">
                  {reviewItem.submitter_name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 text-sm">{reviewItem.submitter_name}</h4>
                  <p className="text-slate-500 text-[11px]">{reviewItem.email}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="p-3 border border-slate-100 rounded-xl">
                  <span className="text-[10px] text-slate-400 font-semibold block">Employee ID</span>
                  <span className="font-bold text-slate-800 text-xs">{reviewItem.employee_id}</span>
                </div>
                <div className="p-3 border border-slate-100 rounded-xl">
                  <span className="text-[10px] text-slate-400 font-semibold block">Department</span>
                  <span className="font-bold text-slate-800 text-xs">{reviewItem.department_name}</span>
                </div>
                <div className="p-3 border border-slate-100 rounded-xl">
                  <span className="text-[10px] text-slate-400 font-semibold block">Applied Date</span>
                  <span className="font-bold text-slate-800 text-xs">
                    {new Date(reviewItem.submitted_date).toLocaleDateString()}
                  </span>
                </div>
                <div className="p-3 border border-slate-100 rounded-xl">
                  <span className="text-[10px] text-slate-400 font-semibold block">Account Status</span>
                  <span className="font-bold text-amber-600 text-xs">{reviewItem.status_label}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => handleReject(reviewItem.id, reviewItem.submitter_name)}
                disabled={actionLoading === reviewItem.id}
                className="px-3.5 py-1.5 border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-semibold transition"
              >
                Reject Request
              </button>
              <button
                onClick={() => handleApprove(reviewItem.id)}
                disabled={actionLoading === reviewItem.id}
                className="px-4 py-1.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-sm"
              >
                Approve Registration
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Customizable Teacher Verification Code Modal */}
      {showCodeModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-center space-y-4 animate-fadeIn">
            <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto shadow-xs">
              <Key className="w-6 h-6 stroke-[2]" />
            </div>

            <div>
              <h3 className="text-sm font-bold text-slate-900">Custom Faculty Verification Code</h3>
              <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                You can edit this token or auto-generate a new one. Teachers entering this code at registration will route directly to your approval queue.
              </p>
            </div>

            {/* Editable or Display View */}
            {isEditingCode ? (
              <div className="space-y-3 p-3.5 bg-slate-50 rounded-2xl border border-teal-200 text-left">
                <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">
                  Custom Code (Alphanumeric)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    disabled={savingCode}
                    value={inputCode}
                    onChange={(e) => setInputCode(e.target.value.toUpperCase())}
                    placeholder="e.g. BCA-2026"
                    className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-sm font-black text-teal-900 uppercase tracking-wider outline-none focus:border-teal-700 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={savingCode}
                    onClick={handleGenerateRandomCode}
                    title="Generate Random Code"
                    className="p-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingCode}
                    onClick={handleSaveCustomCode}
                    className="flex-1 py-1.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-60"
                  >
                    {savingCode ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5" /> Save Code
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={savingCode}
                    onClick={() => {
                      setInputCode(customCode);
                      setIsEditingCode(false);
                    }}
                    className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-xl text-xs font-semibold transition disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex items-center justify-between">
                <div className="text-left">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Active Code
                  </span>
                  <span className="font-mono text-lg font-black text-teal-900 tracking-widest">
                    {customCode}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setInputCode(customCode);
                      setIsEditingCode(true);
                    }}
                    className="p-2 bg-white hover:bg-slate-100 text-slate-600 rounded-xl border border-slate-200 transition shadow-2xs"
                    title="Edit / Customise Code"
                  >
                    <Pencil className="w-3.5 h-3.5 text-slate-500" />
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="flex items-center gap-1 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200 transition shadow-2xs"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={savingCode}
              onClick={() => setShowCodeModal(false)}
              className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
            >
              Close
            </button>
          </div>
        </div>
      )}

    </div>
  );
}