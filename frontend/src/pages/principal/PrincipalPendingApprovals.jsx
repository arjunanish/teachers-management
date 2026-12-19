import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  Clock,
  Building2,
  Calendar,
  Repeat,
  Search,
  RefreshCw,
  Loader2,
  AlertCircle,
  UserCheck,
  ShieldCheck,
  Eye,
} from 'lucide-react';
import principalService from '../../api/principalService';
import { subjectTeacherService } from '../../api/subjectTeacher';

export default function PrincipalPendingApprovals() {
  const [activeTab, setActiveTab] = useState('actionable'); // 'actionable' | 'leave_history' | 'hod_queue'
  const [queueItems, setQueueItems] = useState([]);
  const [leaveRecords, setLeaveRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);

  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadData = useCallback(async (isBg = false) => {
    try {
      if (isBg) setRefreshing(true);
      else setLoading(true);
      setError('');

      const [pendingRes, leaveHistoryRes] = await Promise.all([
        principalService.getPendingApprovals().catch((err) => {
          throw err;
        }),
        subjectTeacherService.getPrincipalLeaveRequests().catch(() => []),
      ]);

      const pendingArr = Array.isArray(pendingRes)
        ? pendingRes
        : pendingRes?.results || [];
      setQueueItems(pendingArr);
      setLeaveRecords(Array.isArray(leaveHistoryRes) ? leaveHistoryRes : []);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Failed to load Principal approval queues from PostgreSQL.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const handleDecision = async (itemId, decision, titleLabel = '') => {
    try {
      setActionLoadingId(itemId);
      setFeedback(null);
      const res = await principalService.reviewApproval(itemId, decision);
      setFeedback({
        type: 'success',
        text:
          res?.message ||
          `${titleLabel || 'Request'} ${decision === 'approve' ? 'approved' : 'rejected'} and saved.`,
      });
      await loadData(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err?.response?.data?.detail ||
          `Unable to ${decision} the selected request.`,
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const actionableItems = useMemo(
    () =>
      queueItems.filter(
        (item) =>
          item.principal_actionable !== false &&
          (item.item_type === 'FACULTY_LEAVE' || item.item_type === 'HOD_APPLICATION')
      ),
    [queueItems]
  );

  const hodQueueItems = useMemo(
    () =>
      queueItems.filter(
        (item) =>
          item.principal_actionable === false ||
          (item.item_type !== 'FACULTY_LEAVE' && item.item_type !== 'HOD_APPLICATION')
      ),
    [queueItems]
  );

  const reviewedLeaves = useMemo(
    () => leaveRecords.filter((lr) => lr.principal_status && lr.principal_status !== 'PENDING'),
    [leaveRecords]
  );

  const departmentOptions = useMemo(() => {
    const map = new Map();
    [...queueItems, ...leaveRecords].forEach((row) => {
      const id = row.department_id;
      const name = row.department_name;
      if (id && name && !map.has(String(id))) {
        map.set(String(id), { id: String(id), name });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [queueItems, leaveRecords]);

  const filterRow = useCallback(
    (row, { isLeaveRecord = false } = {}) => {
      if (selectedDept !== 'ALL' && String(row.department_id || '') !== String(selectedDept)) {
        return false;
      }
      if (!isLeaveRecord && selectedCategory !== 'ALL' && row.category !== selectedCategory) {
        return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = isLeaveRecord
          ? `${row.requester_name || ''} ${row.department_name || ''} ${row.leave_type_label || row.leave_type || ''} ${row.reason || ''}`
          : `${row.requester_name || ''} ${row.title || ''} ${row.subtitle || ''} ${row.department_name || ''} ${row.reason || ''}`;
        if (!hay.toLowerCase().includes(q)) return false;
      }
      return true;
    },
    [selectedDept, selectedCategory, searchQuery]
  );

  const filteredActionable = useMemo(
    () => actionableItems.filter((item) => filterRow(item)),
    [actionableItems, filterRow]
  );
  const filteredReviewedLeaves = useMemo(
    () => reviewedLeaves.filter((lr) => filterRow(lr, { isLeaveRecord: true })),
    [reviewedLeaves, filterRow]
  );
  const filteredHodQueue = useMemo(
    () => hodQueueItems.filter((item) => filterRow(item)),
    [hodQueueItems, filterRow]
  );

  const leaveActionCount = actionableItems.filter((i) => i.item_type === 'FACULTY_LEAVE').length;
  const hodAppActionCount = actionableItems.filter((i) => i.item_type === 'HOD_APPLICATION').length;

  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-10 animate-fadeIn">
      {/* Header & Summary Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10.5px] font-bold text-[#085447] uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>HOD Approved → Principal Final Approval</span>
            </p>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-0.5">
              Pending &amp; Approvals
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Review HOD-approved faculty leave requests and pending HOD registrations awaiting Principal decision.
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-2xs cursor-pointer self-start sm:self-center disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-teal-50/70 border border-teal-200/70 p-3">
            <p className="text-[10.5px] font-bold uppercase text-teal-800">Awaiting Principal</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{actionableItems.length}</p>
            <p className="text-[11px] text-teal-700 font-semibold">Actionable items</p>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-200/70 p-3">
            <p className="text-[10.5px] font-bold uppercase text-amber-800">HOD-Approved Leaves</p>
            <p className="text-2xl font-black text-amber-900 mt-0.5">{leaveActionCount}</p>
            <p className="text-[11px] text-amber-700 font-semibold">Ready for final approval</p>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <p className="text-[10.5px] font-bold uppercase text-slate-500">HOD Applications</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{hodAppActionCount}</p>
            <p className="text-[11px] text-slate-500 font-semibold">Pending registration</p>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 p-3">
            <p className="text-[10.5px] font-bold uppercase text-emerald-800">Reviewed Leaves</p>
            <p className="text-2xl font-black text-emerald-900 mt-0.5">{reviewedLeaves.length}</p>
            <p className="text-[11px] text-emerald-700 font-semibold">Principal finalized</p>
          </div>
        </div>

        {/* Tabs & Filters */}
        <div className="pt-2 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('actionable')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === 'actionable'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Principal Approvals ({actionableItems.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('leave_history')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === 'leave_history'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Finalized Leaves ({reviewedLeaves.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('hod_queue')}
              className={`inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === 'hod_queue'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>HOD Queue · View Only ({hodQueueItems.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search faculty, dept, reason..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
              />
            </div>

            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
            >
              <option value="ALL">All Departments</option>
              {departmentOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            {activeTab !== 'leave_history' && (
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
              >
                <option value="ALL">All Categories</option>
                <option value="Faculty Leave">Faculty Leave</option>
                <option value="HOD Registration">HOD Registration</option>
                <option value="Cross-Dept Subject Allocation">Cross-Dept Allocation</option>
                <option value="Faculty Registration">Faculty Registration</option>
              </select>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </span>
        </div>
      )}

      {/* List Content */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading pending approval requests from PostgreSQL...</span>
        </div>
      ) : activeTab === 'actionable' ? (
        filteredActionable.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
            <ClipboardCheck className="w-9 h-9 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No Requests Awaiting Principal Approval</h3>
            <p className="text-xs text-slate-500">
              Faculty leaves approved by HODs and pending HOD registrations appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredActionable.map((item) => {
              const isBusy = actionLoadingId === item.id;
              const isLeave = item.item_type === 'FACULTY_LEAVE';
              return (
                <div
                  key={item.id}
                  className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3"
                >
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-teal-50 text-[#085447] border border-teal-200">
                          {item.category}
                        </span>
                        {item.department_name && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10.5px] font-bold">
                            <Building2 className="w-3 h-3" />
                            <span>{item.department_name}</span>
                          </span>
                        )}
                        {isLeave && (
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                            HOD Approved · Awaiting Principal
                          </span>
                        )}
                      </div>

                      <h3 className="text-base font-black text-slate-900">
                        {item.title}
                      </h3>
                      <p className="text-xs text-slate-600 font-medium">{item.subtitle}</p>
                      {item.reason && (
                        <p className="text-xs text-slate-700">
                          <strong className="text-slate-900">Reason:</strong> {item.reason}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(item.id, 'reject', item.title)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(item.id, 'approve', item.title)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Approve</span>
                      </button>
                    </div>
                  </div>

                  {isLeave && Array.isArray(item.substitutions) && item.substitutions.length > 0 && (
                    <div className="pt-2.5 border-t border-slate-100">
                      <p className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                        <Repeat className="w-3.5 h-3.5 text-[#085447]" />
                        <span>Substitution Coverage Arranged ({item.substitutions.length})</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {item.substitutions.map((s) => (
                          <span
                            key={s.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700"
                          >
                            <Calendar className="w-3 h-3 text-slate-400" />
                            <span>{s.date}</span>
                            <span>· P{s.period}</span>
                            <span>({s.subject_name || s.class_name})</span>
                            <span>→</span>
                            <strong className="text-[#085447]">{s.substitute_teacher_name}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : activeTab === 'leave_history' ? (
        filteredReviewedLeaves.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
            <UserCheck className="w-9 h-9 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No Finalized Leave History</h3>
            <p className="text-xs text-slate-500">
              Approved and rejected HOD-forwarded leaves will appear here.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Faculty &amp; Department</th>
                    <th className="py-3 px-4">Leave Type &amp; Dates</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">HOD Status</th>
                    <th className="py-3 px-4">Principal Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReviewedLeaves.map((lr) => (
                    <tr key={lr.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{lr.requester_name}</div>
                        <div className="text-[11px] text-slate-500">{lr.department_name || '—'}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-800">{lr.leave_type_label || lr.leave_type}</div>
                        <div className="text-[11px] text-slate-500">
                          {lr.from_date} to {lr.to_date} ({lr.days}d)
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-md text-slate-700">{lr.reason}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {lr.hod_status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                            lr.principal_status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {lr.principal_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : filteredHodQueue.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
          <Clock className="w-9 h-9 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">No Pending HOD-Level Items</h3>
          <p className="text-xs text-slate-500">
            Cross-department subject allocations and faculty registrations awaiting HOD decision appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredHodQueue.map((item) => (
            <div
              key={item.id}
              className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-slate-100 text-slate-700">
                    {item.category}
                  </span>
                  {item.department_name && (
                    <span className="text-[11px] font-bold text-[#085447]">{item.department_name}</span>
                  )}
                </div>
                <p className="text-sm font-bold text-slate-900">{item.title}</p>
                <p className="text-xs text-slate-500">{item.subtitle}</p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold shrink-0 self-start sm:self-center">
                <Eye className="w-3.5 h-3.5" />
                <span>Awaiting HOD Review</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
