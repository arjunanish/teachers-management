import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Users,
  Calendar,
  UserPlus,
  ChevronRight,
  ArrowLeft,
  Search,
  Filter,
  CheckCircle2,
  Loader2,
  History,
  Trash2,
  Eye,
  X,
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherApprovals() {
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');

  // Navigation State: 'HUB' | 'PENDING_APPROVALS' | 'LEAVE_REQUESTS' | 'REGISTERED_STUDENTS'
  const [viewMode, setViewMode] = useState(
    ['PENDING_APPROVALS', 'LEAVE_REQUESTS', 'REGISTERED_STUDENTS'].includes(initialTab)
      ? initialTab
      : 'HUB'
  );

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (['HUB', 'PENDING_APPROVALS', 'LEAVE_REQUESTS', 'REGISTERED_STUDENTS'].includes(tab)) {
      setViewMode(tab);
    }
  }, [searchParams]);

  const [data, setData] = useState({
    counts: { pending_approvals: 0, leave_requests: 0, registered_students: 0 },
    class_info: { name: 'BCA - Semester 3 A', academic_year: '2026-27' },
    pending_approvals: [],
    approval_history: [],
    leave_requests: [],
    leave_history: [],
    registered_students: [],
    registered_history: [],
  });

  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // View Student Details Modal State
  const [viewingStudent, setViewingStudent] = useState(null);

  const [studentToDelete, setStudentToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load live data via teacherService
  const loadApprovalsData = async () => {
    try {
      setLoading(true);
      const approvalsData = await teacherService.getPendingApprovals();
      if (approvalsData) {
        setData(approvalsData);
      }
    } catch (err) {
      console.error('Failed to load approvals data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadApprovalsData();
  }, []);

  // Handle Instant 1-Click Approve or Deny Action via teacherService
  const handleAction = async (id, actionType, category, extraData = {}) => {
    try {
      setActionLoadingId(id);
      await teacherService.actionApprovalRequest(id, {
        action: actionType, // 'APPROVE' | 'DENY'
        category: category, // 'APPROVAL' | 'LEAVE' | 'STUDENT'
        ...extraData,
      });

      const newStatus = actionType === 'APPROVE' ? 'Approved' : 'Denied';

      setData((prev) => {
        const next = { ...prev };

        if (category === 'LEAVE') {
          const item = next.leave_requests.find((r) => r.id === id);
          if (item) {
            next.leave_requests = next.leave_requests.filter((r) => r.id !== id);
            next.leave_history = [{ ...item, status: newStatus }, ...next.leave_history];
            next.counts.leave_requests = Math.max(0, next.counts.leave_requests - 1);
          }
        } else if (category === 'STUDENT') {
          const item = next.registered_students.find((r) => r.id === id);
          if (item) {
            next.registered_students = next.registered_students.filter((r) => r.id !== id);
            next.registered_history = [{ ...item, status: newStatus }, ...next.registered_history];
            next.counts.registered_students = Math.max(0, next.counts.registered_students - 1);
          }
        } else if (category === 'APPROVAL') {
          const item = next.pending_approvals.find((r) => r.id === id);
          if (item) {
            next.pending_approvals = next.pending_approvals.filter((r) => r.id !== id);
            next.approval_history = [{ ...item, status: newStatus }, ...next.approval_history];
            next.counts.pending_approvals = Math.max(0, next.counts.pending_approvals - 1);
          }
        }
        return next;
      });

      if (viewingStudent && viewingStudent.id === id) {
        setViewingStudent(null);
      }

      // Notify TeacherLayout sidebar & top bell badge immediately
      window.dispatchEvent(new Event('approvalsUpdated'));
    } catch (err) {
      console.error('Failed to update action:', err);
      alert(err?.response?.data?.error || err?.response?.data?.detail || 'Failed to process approval action. Please try again.');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Bulk 1-Click Approve All Pending Students via teacherService
  const handleApproveAllStudents = async () => {
    const pendingList = data.registered_students || [];
    if (pendingList.length === 0) return;

    try {
      setBulkApproving(true);
      for (const req of pendingList) {
        await teacherService.actionApprovalRequest(req.id, {
          action: 'APPROVE',
          category: 'STUDENT',
        });
      }
      await loadApprovalsData();
      window.dispatchEvent(new Event('approvalsUpdated'));
    } catch (err) {
      console.error('Bulk approval error:', err);
      alert('Some student approvals could not be completed. Refreshing list.');
      await loadApprovalsData();
      window.dispatchEvent(new Event('approvalsUpdated'));
    } finally {
      setBulkApproving(false);
    }
  };

  // Permanent Student Deletion via teacherService
  const handlePermanentDelete = async () => {
    if (!studentToDelete) return;
    try {
      setIsDeleting(true);
      const targetId = studentToDelete.student_id || studentToDelete.id;
      const enrollmentId = studentToDelete.enrollment_id || null;

      await teacherService.deleteStudentPermanently(targetId, enrollmentId);

      setData((prev) => {
        const next = { ...prev };
        next.registered_students = (next.registered_students || []).filter(
          (r) => r.id !== studentToDelete.id && r.student_id !== studentToDelete.student_id
        );
        next.registered_history = (next.registered_history || []).filter(
          (r) => r.id !== studentToDelete.id && r.student_id !== studentToDelete.student_id
        );
        next.counts.registered_students = next.registered_students.length;
        return next;
      });
      if (viewingStudent && viewingStudent.id === studentToDelete.id) {
        setViewingStudent(null);
      }
      setStudentToDelete(null);
      window.dispatchEvent(new Event('approvalsUpdated'));
    } catch (err) {
      alert(err?.response?.data?.detail || err?.response?.data?.message || 'Failed to delete student.');
    } finally {
      setIsDeleting(false);
    }
  };

  // -------------------------------------------------------------
  // Filtered Lists for Each Detail Table
  // -------------------------------------------------------------
  const filteredApprovals = useMemo(() => {
    const list = [...(data.pending_approvals || []), ...(data.approval_history || [])];
    return list.filter((item) => {
      if (statusFilter !== 'ALL' && item.status.toUpperCase() !== statusFilter.toUpperCase()) return false;
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchName = (item.student_name || '').toLowerCase().includes(q);
        const matchReq = (item.request_type || '').toLowerCase().includes(q);
        if (!matchName && !matchReq) return false;
      }
      return true;
    });
  }, [data.pending_approvals, data.approval_history, searchQuery, statusFilter]);

  const filteredLeaves = useMemo(() => {
    const list = [...(data.leave_requests || []), ...(data.leave_history || [])];
    return list.filter((item) => {
      if (statusFilter !== 'ALL' && item.status.toUpperCase() !== statusFilter.toUpperCase()) return false;
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchName = (item.student_name || '').toLowerCase().includes(q);
        const matchReason = (item.reason || '').toLowerCase().includes(q);
        if (!matchName && !matchReason) return false;
      }
      return true;
    });
  }, [data.leave_requests, data.leave_history, searchQuery, statusFilter]);

  const filteredRegistered = useMemo(() => {
    const list = [...(data.registered_students || []), ...(data.registered_history || [])];
    return list.filter((item) => {
      if (statusFilter !== 'ALL' && item.status.toUpperCase() !== statusFilter.toUpperCase()) return false;
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchName = (item.student_name || '').toLowerCase().includes(q);
        const matchApp = (item.application_id || '').toLowerCase().includes(q);
        const matchEmail = (item.email || '').toLowerCase().includes(q);
        const matchUser = (item.username || '').toLowerCase().includes(q);
        if (!matchName && !matchApp && !matchEmail && !matchUser) return false;
      }
      return true;
    });
  }, [data.registered_students, data.registered_history, searchQuery, statusFilter]);

  const studentLeaveStats = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const allLeaves = [...(data.leave_requests || []), ...(data.leave_history || [])];
    const studentRecords = allLeaves.filter((l) =>
      l.student_name.toLowerCase().includes(searchQuery.toLowerCase().trim())
    );
    if (studentRecords.length === 0) return null;

    const totalDays = studentRecords.reduce((acc, curr) => acc + (curr.total_days || 1), 0);
    const approvedCount = studentRecords.filter((l) => l.status === 'Approved').length;
    const pendingCount = studentRecords.filter((l) => l.status === 'Pending').length;

    return {
      student_name: studentRecords[0].student_name,
      total_leaves: studentRecords.length,
      total_days: totalDays,
      approved_count: approvedCount,
      pending_count: pendingCount,
      records: studentRecords,
    };
  }, [searchQuery, data.leave_requests, data.leave_history]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading student approval requests...</span>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 1. HUB VIEW
  // -------------------------------------------------------------
  if (viewMode === 'HUB') {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <span>Class Management</span>
          <span>&rsaquo;</span>
          <span className="text-slate-700 font-bold">Pending Approval</span>
        </div>

        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Pending Approval</h1>
          <p className="text-xs text-slate-500 mt-1">Review student and class requests</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2">
          {/* Card 1: Pending Approvals */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs flex flex-col justify-between hover:shadow-md transition">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-full bg-[#e8f5f1] flex items-center justify-center text-[#085447]">
                  <Users className="w-6 h-6" />
                </div>
                <ChevronRight className="w-5 h-5 text-[#085447]" />
              </div>

              <div>
                <div className="text-3xl font-black text-slate-900">
                  {String(data.counts?.pending_approvals ?? 0).padStart(2, '0')}
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-1">Pending Approvals</h3>
                <p className="text-xs text-slate-500 mt-1">Student course requests awaiting review</p>
              </div>
            </div>

            <div className="pt-6">
              <button
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setViewMode('PENDING_APPROVALS');
                }}
                className="w-full py-2.5 px-4 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>View requests</span>
                <span>&rarr;</span>
              </button>
            </div>
          </div>

          {/* Card 2: Leave Requests */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs flex flex-col justify-between hover:shadow-md transition">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-full bg-[#fff4e8] flex items-center justify-center text-[#e67e22]">
                  <Calendar className="w-6 h-6" />
                </div>
                <ChevronRight className="w-5 h-5 text-[#e67e22]" />
              </div>

              <div>
                <div className="text-3xl font-black text-slate-900">
                  {String(data.counts?.leave_requests ?? 0).padStart(2, '0')}
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-1">Leave Requests</h3>
                <p className="text-xs text-slate-500 mt-1">Leave applications to review</p>
              </div>
            </div>

            <div className="pt-6">
              <button
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setViewMode('LEAVE_REQUESTS');
                }}
                className="w-full py-2.5 px-4 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>View requests</span>
                <span>&rarr;</span>
              </button>
            </div>
          </div>

          {/* Card 3: Registered Students */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs flex flex-col justify-between hover:shadow-md transition">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-full bg-[#e8f5f1] flex items-center justify-center text-[#085447]">
                  <UserPlus className="w-6 h-6" />
                </div>
                {(data.counts?.registered_students ?? 0) > 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                    Action Needed
                  </span>
                ) : (
                  <ChevronRight className="w-5 h-5 text-[#085447]" />
                )}
              </div>

              <div>
                <div className="text-3xl font-black text-slate-900">
                  {String(data.counts?.registered_students ?? 0).padStart(2, '0')}
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-1">Registered Students</h3>
                <p className="text-xs text-slate-500 mt-1">New student registrations awaiting review</p>
              </div>
            </div>

            <div className="pt-6">
              <button
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setViewMode('REGISTERED_STUDENTS');
                }}
                className="w-full py-2.5 px-4 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>View students</span>
                <span>&rarr;</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 2. PENDING APPROVALS DETAIL TABLE
  // -------------------------------------------------------------
  if (viewMode === 'PENDING_APPROVALS') {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <span>Class Management</span>
          <span>&rsaquo;</span>
          <span className="cursor-pointer hover:text-slate-600" onClick={() => setViewMode('HUB')}>
            Pending Approval
          </span>
          <span>&rsaquo;</span>
          <span className="text-slate-800 font-bold">Pending Approvals</span>
        </div>

        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Pending Approvals</h1>
          <p className="text-xs text-slate-500 mt-1">Review and approve student requests</p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <button
            onClick={() => setViewMode('HUB')}
            className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer self-start sm:self-auto"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Pending Approval</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by student name or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs w-64"
              />
            </div>

            <div className="relative">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="appearance-none pl-3 pr-8 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
              >
                <option value="ALL">All Status</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="DENIED">Denied</option>
              </select>
              <Filter className="w-3 h-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4 w-12">#</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Batch / Class</th>
                  <th className="py-3 px-4">Request Type</th>
                  <th className="py-3 px-4">Submitted On</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApprovals.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="py-12 text-center text-slate-400 font-medium">
                      No approval requests matching your criteria.
                    </td>
                  </tr>
                ) : (
                  filteredApprovals.map((req, idx) => (
                    <tr key={req.id || idx} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{req.student_name}</td>
                      <td className="py-3 px-4 text-slate-600">{req.class_name}</td>
                      <td className="py-3 px-4 text-slate-700 font-medium">{req.request_type}</td>
                      <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">{req.submitted_on}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-3 py-0.5 rounded-full text-[11px] font-bold ${
                            req.status === 'Pending'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200/80'
                              : req.status === 'Approved'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {req.status === 'Pending' ? (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => handleAction(req.id, 'APPROVE', 'APPROVAL')}
                              disabled={actionLoadingId === req.id}
                              className="px-3.5 py-1 bg-[#085447] hover:bg-[#064237] text-white rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleAction(req.id, 'DENY', 'APPROVAL')}
                              disabled={actionLoadingId === req.id}
                              className="px-3.5 py-1 border border-rose-300 text-rose-600 hover:bg-rose-50 rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                            >
                              Deny
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 text-center block font-medium">Completed</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 3. LEAVE REQUESTS DETAIL TABLE
  // -------------------------------------------------------------
  if (viewMode === 'LEAVE_REQUESTS') {
    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <span>Class Management</span>
          <span>&rsaquo;</span>
          <span className="cursor-pointer hover:text-slate-600" onClick={() => setViewMode('HUB')}>
            Pending Approval
          </span>
          <span>&rsaquo;</span>
          <span className="text-slate-800 font-bold">Leave Requests</span>
        </div>

        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Leave Requests</h1>
          <p className="text-xs text-slate-500 mt-1">Review and approve leave applications</p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <button
            onClick={() => setViewMode('HUB')}
            className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer self-start sm:self-auto"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Pending Approval</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by student name or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs w-64"
              />
            </div>

            <div className="relative">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="appearance-none pl-3 pr-8 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
              >
                <option value="ALL">All Status</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="DENIED">Denied</option>
              </select>
              <Filter className="w-3 h-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        {studentLeaveStats && (
          <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 shadow-xs space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#085447]" />
                <span className="text-xs font-bold text-[#085447]">
                  Leave Profile for {studentLeaveStats.student_name}
                </span>
              </div>
              <span className="text-xs font-extrabold text-[#085447]">
                Total {studentLeaveStats.total_days} days taken ({studentLeaveStats.approved_count} approved · {studentLeaveStats.pending_count} pending)
              </span>
            </div>
            <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
              {studentLeaveStats.records.map((r, i) => (
                <span
                  key={i}
                  className="px-2.5 py-1 bg-white border border-teal-200 text-teal-900 rounded-lg font-medium"
                >
                  {r.leave_dates} · <strong className="font-bold">{r.reason}</strong> ({r.status})
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4 w-12">#</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Batch / Class</th>
                  <th className="py-3 px-4">Leave Dates</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Submitted On</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLeaves.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="py-12 text-center text-slate-400 font-medium">
                      No leave applications found matching your criteria.
                    </td>
                  </tr>
                ) : (
                  filteredLeaves.map((req, idx) => (
                    <tr key={req.id || idx} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{req.student_name}</td>
                      <td className="py-3 px-4 text-slate-600">{req.class_name}</td>
                      <td className="py-3 px-4 font-mono font-medium text-slate-800 text-[11px]">{req.leave_dates}</td>
                      <td className="py-3 px-4 text-slate-600">{req.reason}</td>
                      <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">{req.submitted_on}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-3 py-0.5 rounded-full text-[11px] font-bold ${
                            req.status === 'Pending'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200/80'
                              : req.status === 'Approved'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {req.status === 'Pending' ? (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => handleAction(req.id, 'APPROVE', 'LEAVE')}
                              disabled={actionLoadingId === req.id}
                              className="px-3.5 py-1 bg-[#085447] hover:bg-[#064237] text-white rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleAction(req.id, 'DENY', 'LEAVE')}
                              disabled={actionLoadingId === req.id}
                              className="px-3.5 py-1 border border-rose-300 text-rose-600 hover:bg-rose-50 rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                            >
                              Deny
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 text-center block font-medium">Completed</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 4. REGISTERED STUDENTS DETAIL TABLE (View + Instant 1-Click Approve)
  // -------------------------------------------------------------
  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
        <span>Class Management</span>
        <span>&rsaquo;</span>
        <span className="cursor-pointer hover:text-slate-600" onClick={() => setViewMode('HUB')}>
          Pending Approval
        </span>
        <span>&rsaquo;</span>
        <span className="text-slate-800 font-bold">Registered Students</span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Registered Students</h1>
          <p className="text-xs text-slate-500 mt-1">
            Inspect registration details and approve new student accounts immediately · Additional official details can be updated anytime from Students &rarr; Edit Profile.
          </p>
        </div>

        {(data.registered_students || []).length > 1 && (
          <button
            type="button"
            disabled={bulkApproving}
            onClick={handleApproveAllStudents}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs transition disabled:opacity-50 self-start sm:self-auto cursor-pointer"
          >
            {bulkApproving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>
              {bulkApproving
                ? 'Approving all...'
                : `Approve All Pending (${data.registered_students.length})`}
            </span>
          </button>
        )}
      </div>

      {/* Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <button
          onClick={() => setViewMode('HUB')}
          className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer self-start sm:self-auto"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Pending Approval</span>
        </button>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by student name or application ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs w-72"
            />
          </div>

          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="appearance-none pl-3 pr-8 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
            >
              <option value="ALL">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="DENIED">Denied</option>
            </select>
            <Filter className="w-3 h-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Table Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4 w-10">#</th>
                <th className="py-3 px-4">Student & Account</th>
                <th className="py-3 px-4">Contact & DOB</th>
                <th className="py-3 px-4">Batch & Cohort</th>
                <th className="py-3 px-4">App ID / Adm No.</th>
                <th className="py-3 px-4">Submitted On</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRegistered.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-400 font-medium">
                    No student registrations found matching your criteria.
                  </td>
                </tr>
              ) : (
                filteredRegistered.map((req, idx) => (
                  <tr key={req.id || idx} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-4 text-slate-400 font-mono">{idx + 1}</td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{req.student_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5 mt-0.5">
                        <span className="text-[#085447] font-semibold">{req.email || req.username}</span>
                        {req.username && req.email && req.username !== req.email && (
                          <span className="text-slate-400 font-normal">(@{req.username})</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800 font-medium">{req.phone || '—'}</div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">DOB: {req.date_of_birth || '—'}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800 font-medium">{req.course}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {req.batch ? `${req.batch} · ` : ''}{req.semester_label || 'Current Sem'}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono font-medium text-slate-700 text-[11px]">
                      {req.admission_number || req.application_id}
                    </td>
                    <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">{req.submitted_on}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block px-3 py-0.5 rounded-full text-[11px] font-bold ${
                          req.status === 'Pending'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200/80'
                            : req.status === 'Approved'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {req.status}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {req.status === 'Pending' ? (
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingStudent(req)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-xs transition cursor-pointer inline-flex items-center gap-1"
                            title="View Student Registration Details"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#085447]" />
                            <span>View</span>
                          </button>
                          <button
                            onClick={() => handleAction(req.id, 'APPROVE', 'STUDENT')}
                            disabled={actionLoadingId === req.id || bulkApproving}
                            className="px-3 py-1 bg-[#085447] hover:bg-[#064237] text-white rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                          >
                            {actionLoadingId === req.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : null}
                            <span>Approve</span>
                          </button>
                          <button
                            onClick={() => handleAction(req.id, 'DENY', 'STUDENT')}
                            disabled={actionLoadingId === req.id || bulkApproving}
                            className="px-3 py-1 border border-rose-300 text-rose-600 hover:bg-rose-50 rounded-lg font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                          >
                            Deny
                          </button>
                          <button
                            onClick={() => setStudentToDelete(req)}
                            disabled={actionLoadingId === req.id || bulkApproving}
                            className="p-1 hover:bg-rose-100 text-rose-500 rounded-lg transition cursor-pointer"
                            title="Permanently Delete Student"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setViewingStudent(req)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-xs transition cursor-pointer inline-flex items-center gap-1"
                            title="View Student Registration Details"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#085447]" />
                            <span>View</span>
                          </button>
                          <button
                            onClick={() => setStudentToDelete(req)}
                            className="p-1 hover:bg-rose-100 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                            title="Permanently Purge Record from DB"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* View Student Registration Details Modal (Read-Only Summary) */}
      {viewingStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/80">
                    STUDENT REGISTRATION DETAILS
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      viewingStudent.status === 'Pending'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : viewingStudent.status === 'Approved'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {viewingStudent.status}
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900 mt-1.5">
                  {viewingStudent.student_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {viewingStudent.course} · Submitted on {viewingStudent.submitted_on}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingStudent(null)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 grid grid-cols-2 gap-3.5 text-xs">
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Admission / Application ID</span>
                <span className="font-mono font-bold text-slate-900 mt-0.5 block">
                  {viewingStudent.admission_number || viewingStudent.application_id || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Class Roll Number</span>
                <span className="font-mono font-bold text-slate-900 mt-0.5 block">
                  {viewingStudent.roll_number || 'Not Assigned Yet'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">University Register No.</span>
                <span className="font-mono font-semibold text-slate-800 mt-0.5 block">
                  {viewingStudent.register_number || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Login Username</span>
                <span className="font-mono font-bold text-[#085447] mt-0.5 block break-all">
                  {viewingStudent.username || viewingStudent.email || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Institutional / Personal Email</span>
                <span className="font-mono font-medium text-slate-800 mt-0.5 block break-all">
                  {viewingStudent.email || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Phone Number</span>
                <span className="font-semibold text-slate-800 mt-0.5 block">
                  {viewingStudent.phone || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Date of Birth</span>
                <span className="font-mono font-medium text-slate-800 mt-0.5 block">
                  {viewingStudent.date_of_birth || '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 font-medium block">Batch & Semester</span>
                <span className="font-medium text-slate-800 mt-0.5 block">
                  {viewingStudent.batch ? `${viewingStudent.batch} · ` : ''}{viewingStudent.semester_label || 'Current Sem'}
                </span>
              </div>
              {viewingStudent.department && (
                <div>
                  <span className="text-[11px] text-slate-400 font-medium block">Department</span>
                  <span className="font-medium text-slate-800 mt-0.5 block">{viewingStudent.department}</span>
                </div>
              )}
              {(viewingStudent.father_name || viewingStudent.mother_name) && (
                <div>
                  <span className="text-[11px] text-slate-400 font-medium block">Parent / Guardian</span>
                  <span className="font-medium text-slate-800 mt-0.5 block">
                    {viewingStudent.father_name || viewingStudent.mother_name}
                  </span>
                </div>
              )}
              {viewingStudent.address && (
                <div className="col-span-2">
                  <span className="text-[11px] text-slate-400 font-medium block">Address</span>
                  <span className="font-medium text-slate-800 mt-0.5 block">{viewingStudent.address}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setViewingStudent(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                Close
              </button>
              {viewingStudent.status === 'Pending' && (
                <>
                  <button
                    type="button"
                    disabled={actionLoadingId === viewingStudent.id}
                    onClick={() => handleAction(viewingStudent.id, 'DENY', 'STUDENT')}
                    className="px-4 py-2 border border-rose-300 text-rose-600 hover:bg-rose-50 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    disabled={actionLoadingId === viewingStudent.id}
                    onClick={() => handleAction(viewingStudent.id, 'APPROVE', 'STUDENT')}
                    className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {actionLoadingId === viewingStudent.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>Approve Student</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Student Confirmation Modal */}
      {studentToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4 animate-scaleUp text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Permanently Delete Student Record?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to permanently delete{' '}
                <span className="font-bold text-slate-800">
                  {studentToDelete.student_name || studentToDelete.full_name || studentToDelete.name}
                </span>
                ?
              </p>
              <div className="p-3 mt-3 bg-red-50 rounded-xl border border-red-200 text-[11px] text-red-700 text-left space-y-1">
                <p className="font-bold">Warning: Full Database Purge</p>
                <p>
                  This will completely purge this student, their academic enrollments, attendance, internal marks, course registrations, and auth login account from the database. This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStudentToDelete(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handlePermanentDelete}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center gap-1 cursor-pointer"
              >
                {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Yes, Permanently Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}