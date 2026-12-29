import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  Filter,
  Plus,
  Bell,
  CheckCircle2,
  AlertCircle,
  Receipt as ReceiptIcon,
  Eye,
  X,
  Loader2,
  Calendar,
  IndianRupee,
  User,
  Printer,
  Edit2,
  Trash2
} from 'lucide-react';
import apiClient from '../../api/client';
import { useResolvedReadOnly } from '../../context/HodStreamContext';

export default function TeacherFine({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const isEmbeddedReadOnly = Boolean(isReadOnlyMode && filterContext);
  const [fines, setFines] = useState([]);
  const [students, setStudents] = useState([]);
  const [metrics, setMetrics] = useState({
    total_issued: 0,
    total_records: 0,
    outstanding: 0,
    unpaid_records: 0,
    collected: 0,
    paid_records: 0,
    students_with_dues: 0
  });
  const [loading, setLoading] = useState(true);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Modals & Active Edit State
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingFineId, setEditingFineId] = useState(null);
  const [receiptModalItem, setReceiptModalItem] = useState(null);
  const [detailsModalItem, setDetailsModalItem] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [actionMessage, setActionMessage] = useState({ type: '', text: '' });

  // Form State
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState('');
  const [fineType, setFineType] = useState('Uniform violation');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('500');
  const [fineDate, setFineDate] = useState(new Date().toISOString().split('T')[0]);

  const loadFineData = useCallback(async () => {
    try {
      setLoading(true);
      const params = {};
      if (filterContext?.academic_level) params.academic_level = filterContext.academic_level;
      if (filterContext?.department_id) params.department_id = filterContext.department_id;
      if (filterContext?.academic_year_id) params.academic_year_id = filterContext.academic_year_id;
      if (filterContext?.year_number) params.year_number = filterContext.year_number;
      if (filterContext?.semester) params.semester = filterContext.semester;
      const res = await apiClient.get('/faculty/fines/', { params });
      if (res.data) {
        setFines(res.data.fines || []);
        setMetrics(
          res.data.metrics || {
            total_issued: 0,
            total_records: 0,
            outstanding: 0,
            unpaid_records: 0,
            collected: 0,
            paid_records: 0,
            students_with_dues: 0
          }
        );
        setStudents(res.data.students || []);
        if (res.data.students?.length > 0 && !selectedEnrollmentId) {
          setSelectedEnrollmentId(res.data.students[0].enrollment_id);
        }
      }
    } catch (err) {
      console.error('Failed to load fines:', err);
    } finally {
      setLoading(false);
    }
  }, [
    filterContext?.academic_level,
    filterContext?.department_id,
    filterContext?.academic_year_id,
    filterContext?.year_number,
    filterContext?.semester,
    selectedEnrollmentId,
  ]);

  useEffect(() => {
    loadFineData();
  }, [loadFineData]);

  const filteredFines = useMemo(() => {
    return fines.filter((item) => {
      if (statusFilter !== 'ALL' && item.status.toUpperCase() !== statusFilter.toUpperCase()) {
        return false;
      }
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchName = (item.student_name || '').toLowerCase().includes(q);
        const matchType = (item.fine_type || '').toLowerCase().includes(q);
        const matchRoll = (item.student_roll || '').toLowerCase().includes(q);
        const matchReason = (item.reason || '').toLowerCase().includes(q);
        if (!matchName && !matchType && !matchRoll && !matchReason) return false;
      }
      return true;
    });
  }, [fines, searchQuery, statusFilter]);

  // Open Add Modal
  const handleOpenAddModal = () => {
    setEditingFineId(null);
    setFineType('Uniform violation');
    setReason('');
    setAmount('500');
    setFineDate(new Date().toISOString().split('T')[0]);
    if (students.length > 0) setSelectedEnrollmentId(students[0].enrollment_id);
    setShowFormModal(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (item) => {
    setEditingFineId(item.id);
    setFineType(item.fine_type);
    setReason(item.reason);
    setAmount(String(item.amount));
    // Date formatting to YYYY-MM-DD
    try {
      const d = new Date(item.date);
      setFineDate(!isNaN(d) ? d.toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    } catch {
      setFineDate(new Date().toISOString().split('T')[0]);
    }
    setShowFormModal(true);
  };

  // Create or Update Fine
  const handleSubmitForm = async (e) => {
    e.preventDefault();
    if (!amount) {
      alert('Please enter a fine amount.');
      return;
    }

    try {
      setSubmitting(true);
      if (editingFineId) {
        // Edit existing fine
        await apiClient.patch(`/faculty/fines/${editingFineId}/`, {
          fine_type: fineType,
          reason: reason || `${fineType} reported.`,
          amount: Number(amount),
          date: fineDate
        });
        setActionMessage({ type: 'success', text: 'Fine updated successfully.' });
      } else {
        // Create new fine
        if (!selectedEnrollmentId) {
          alert('Please select a student.');
          setSubmitting(false);
          return;
        }
        await apiClient.post('/faculty/fines/', {
          enrollment_id: selectedEnrollmentId,
          fine_type: fineType,
          reason: reason || `${fineType} reported by class teacher.`,
          amount: Number(amount),
          date: fineDate
        });
        setActionMessage({ type: 'success', text: 'Fine issued and notification dispatched.' });
      }

      setShowFormModal(false);
      setTimeout(() => setActionMessage({ type: '', text: '' }), 3500);
      loadFineData();
    } catch (err) {
      console.error('Failed to save fine:', err);
      alert('Failed to save fine record. Please check details.');
    } finally {
      setSubmitting(false);
    }
  };

  // Delete Fine
  const handleDeleteFine = async (fineId) => {
    if (!window.confirm('Are you sure you want to delete this fine record?')) return;
    try {
      setActionLoadingId(fineId);
      await apiClient.delete(`/faculty/fines/${fineId}/`);
      setActionMessage({ type: 'success', text: 'Fine record deleted successfully.' });
      setTimeout(() => setActionMessage({ type: '', text: '' }), 3500);
      loadFineData();
    } catch (err) {
      console.error('Failed to delete fine:', err);
      alert('Failed to delete fine.');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Mark Paid
  const handleMarkAsPaid = async (fineId) => {
    try {
      setSubmitting(true);
      const res = await apiClient.post(`/faculty/fines/${fineId}/mark-paid/`);
      setDetailsModalItem(null);
      setActionMessage({
        type: 'success',
        text: `Payment recorded! Receipt generated: ${res.data.receipt_number}`
      });
      setTimeout(() => setActionMessage({ type: '', text: '' }), 3500);
      loadFineData();
    } catch (err) {
      console.error('Failed to mark paid:', err);
      alert('Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  // Send Bulk Reminders
  const handleSendReminders = async () => {
    try {
      const res = await apiClient.post('/faculty/fines/send-reminders/');
      setActionMessage({
        type: 'success',
        text: `Payment reminders sent to ${res.data.reminders_sent || metrics.students_with_dues} students with dues.`
      });
      setTimeout(() => setActionMessage({ type: '', text: '' }), 4000);
    } catch (err) {
      console.error('Failed to send reminders:', err);
      alert('Failed to send reminders.');
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3 font-sans">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading fine register & records...</span>
      </div>
    );
  }

  return (
    <div className={isEmbeddedReadOnly ? "space-y-3 pb-4 font-sans text-slate-800" : "space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800"}>
      {/* Top Header */}
      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-400 mb-1">
              <span>Class teacher</span>
              <span>&rsaquo;</span>
              <span className="text-slate-700 font-bold">Fine</span>
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Fine</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Class fine register · Track issued fines, outstanding balances and payment receipts.
            </p>
          </div>

          {!isReadOnlyMode && (
            <button
              onClick={handleOpenAddModal}
              className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Fine</span>
            </button>
          )}
        </div>
      )}

      {actionMessage.text && (
        <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{actionMessage.text}</span>
        </div>
      )}

      {/* 4 Summary Metric Cards */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 ${isEmbeddedReadOnly ? 'gap-3' : 'gap-4'}`}>
        <div className={`bg-white rounded-2xl border border-slate-200/90 ${isEmbeddedReadOnly ? 'p-3.5' : 'p-5'} shadow-xs`}>
          <div className="text-[11px] font-medium text-slate-400">Total fines issued</div>
          <div className={`${isEmbeddedReadOnly ? 'text-xl' : 'text-2xl'} font-black text-slate-900 mt-1`}>₹{metrics.total_issued.toLocaleString()}</div>
          <div className="text-[11px] text-slate-400 mt-1">{metrics.total_records} fine records this semester</div>
        </div>

        <div className={`bg-white rounded-2xl border border-slate-200/90 ${isEmbeddedReadOnly ? 'p-3.5' : 'p-5'} shadow-xs`}>
          <div className="text-[11px] font-medium text-slate-400">Outstanding fines</div>
          <div className={`${isEmbeddedReadOnly ? 'text-xl' : 'text-2xl'} font-black text-slate-900 mt-1`}>₹{metrics.outstanding.toLocaleString()}</div>
          <div className="text-[11px] text-slate-400 mt-1">{metrics.unpaid_records} unpaid records</div>
        </div>

        <div className={`bg-white rounded-2xl border border-slate-200/90 ${isEmbeddedReadOnly ? 'p-3.5' : 'p-5'} shadow-xs`}>
          <div className="text-[11px] font-medium text-slate-400">Amount collected</div>
          <div className={`${isEmbeddedReadOnly ? 'text-xl' : 'text-2xl'} font-black text-slate-900 mt-1`}>₹{metrics.collected.toLocaleString()}</div>
          <div className="text-[11px] text-slate-400 mt-1">{metrics.paid_records} paid records</div>
        </div>

        <div className={`bg-white rounded-2xl border border-slate-200/90 ${isEmbeddedReadOnly ? 'p-3.5' : 'p-5'} shadow-xs`}>
          <div className="text-[11px] font-medium text-slate-400">Students with dues</div>
          <div className={`${isEmbeddedReadOnly ? 'text-xl' : 'text-2xl'} font-black text-slate-900 mt-1`}>
            {String(metrics.students_with_dues).padStart(2, '0')}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Payment reminders available</div>
        </div>
      </div>

      {/* Search Bar + Filter + Send Reminders */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student or fine type"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs"
            />
          </div>

          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="appearance-none pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
            >
              <option value="ALL">All payment statuses</option>
              <option value="UNPAID">Unpaid</option>
              <option value="PAID">Paid</option>
            </select>
            <Filter className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {!isReadOnlyMode && (
          <button
            onClick={handleSendReminders}
            className="px-3.5 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-slate-500" />
            <span>Send reminders</span>
          </button>
        )}
      </div>

      {/* Main Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Fine Type</th>
                <th className="py-3 px-4">Reason</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Payment Status</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFines.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-400 font-medium">
                    No fine records found matching your filters.
                  </td>
                </tr>
              ) : (
                filteredFines.map((row) => {
                  const isPaid = row.status === 'Paid';
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 font-bold text-slate-900">{row.student_name}</td>
                      <td className="py-3 px-4 font-mono text-slate-600 text-[11px]">{row.student_roll}</td>
                      <td className="py-3 px-4 font-medium text-slate-700">{row.fine_type}</td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">{row.reason}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">₹{row.amount}</td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">{row.date}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-3 py-0.5 rounded-full text-[11px] font-bold ${
                            isPaid
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border border-amber-200/80'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {isPaid ? (
                            <button
                              onClick={() => setReceiptModalItem(row)}
                              className="px-2.5 py-1 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                              Receipt
                            </button>
                          ) : (
                            <button
                              onClick={() => setDetailsModalItem(row)}
                              className="px-2.5 py-1 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                              View Details
                            </button>
                          )}

                          {!isReadOnlyMode && (
                            <>
                              {/* Edit Button */}
                              <button
                                onClick={() => handleOpenEditModal(row)}
                                title="Edit fine"
                                className="p-1.5 border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-lg transition cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>

                              {/* Delete Button */}
                              <button
                                onClick={() => handleDeleteFine(row.id)}
                                disabled={actionLoadingId === row.id}
                                title="Delete fine"
                                className="p-1.5 border border-rose-200 hover:bg-rose-50 text-rose-600 rounded-lg transition cursor-pointer disabled:opacity-50"
                              >
                                {actionLoadingId === row.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="p-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-500 gap-2">
          <div>Showing all {filteredFines.length} fine records · Currency: INR</div>
        </div>
      </div>

      {/* Add / Edit Fine Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingFineId ? 'Edit Fine Record' : 'Issue New Fine'}
                </h2>
                <p className="text-xs text-slate-400">
                  {editingFineId ? 'Update fine details or amount' : 'Record a disciplinary or administrative penalty'}
                </p>
              </div>
              <button onClick={() => setShowFormModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="space-y-3.5 text-xs">
              {!editingFineId && (
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Select Student</label>
                  <select
                    value={selectedEnrollmentId}
                    onChange={(e) => setSelectedEnrollmentId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  >
                    {students.map((s) => (
                      <option key={s.enrollment_id} value={s.enrollment_id}>
                        {s.name} ({s.admission_number})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 block mb-1">Fine Issue / Category</label>
                <select
                  value={fineType}
                  onChange={(e) => setFineType(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                >
                  <option value="Uniform violation">Uniform violation</option>
                  <option value="ID replacement">ID replacement / No badge</option>
                  <option value="Late arrival">Late arrival to class</option>
                  <option value="Library">Library overdue / Book loss</option>
                  <option value="Lab damage">Lab equipment damage</option>
                  <option value="Disciplinary">Disciplinary misconduct</option>
                  <option value="Late fee">Late submission fee</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Date</label>
                  <input
                    type="date"
                    value={fineDate}
                    onChange={(e) => setFineDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Reason / Description</label>
                <textarea
                  rows={2}
                  placeholder="e.g. Uniform violation or lost ID replacement."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingFineId ? 'Update Fine' : 'Issue Fine'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Details Modal */}
      {detailsModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">Fine Details</h2>
              <button onClick={() => setDetailsModalItem(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Student</span>
                <span className="font-bold text-slate-800">{detailsModalItem.student_name}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Student ID</span>
                <span className="font-mono font-bold text-slate-800">{detailsModalItem.student_roll}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Fine Type</span>
                <span className="font-bold text-slate-800">{detailsModalItem.fine_type}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Amount</span>
                <span className="font-extrabold text-slate-900 text-sm">₹{detailsModalItem.amount}</span>
              </div>
              <div className="py-1">
                <span className="text-slate-400 block mb-0.5">Reason:</span>
                <p className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-700">{detailsModalItem.reason}</p>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-2">
              <button
                onClick={() => setDetailsModalItem(null)}
                className={`${isReadOnlyMode ? 'w-full' : 'w-1/2'} py-2 border border-slate-200 text-slate-600 rounded-xl font-bold hover:bg-slate-50 cursor-pointer text-xs`}
              >
                Close
              </button>
              {!isReadOnlyMode && (
                <button
                  onClick={() => handleMarkAsPaid(detailsModalItem.id)}
                  disabled={submitting}
                  className="w-1/2 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl font-bold shadow-xs cursor-pointer text-xs flex items-center justify-center gap-1.5"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Mark as Paid</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Official Receipt Modal */}
      {receiptModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="text-center pb-3 border-b border-slate-100 space-y-1">
              <h2 className="text-base font-black text-slate-900 uppercase tracking-tight">CHMM College</h2>
              <p className="text-[11px] text-slate-400">Official Fine Collection Receipt</p>
              <div className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 mt-1">
                PAID & CLEARED
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Receipt No</span>
                <span className="font-mono font-bold text-slate-800">{receiptModalItem.receipt_number}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Student Name</span>
                <span className="font-bold text-slate-800">{receiptModalItem.student_name}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Student ID</span>
                <span className="font-mono font-bold text-slate-800">{receiptModalItem.student_roll}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Particulars</span>
                <span className="font-medium text-slate-800">{receiptModalItem.fine_type}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Amount Paid</span>
                <span className="font-black text-emerald-800 text-sm">₹{receiptModalItem.amount}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-400">Date Paid</span>
                <span className="font-mono text-slate-700">{receiptModalItem.paid_at || receiptModalItem.date}</span>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-2">
              <button
                onClick={() => setReceiptModalItem(null)}
                className="w-1/2 py-2 border border-slate-200 text-slate-600 rounded-xl font-bold hover:bg-slate-50 cursor-pointer text-xs"
              >
                Close
              </button>
              <button
                onClick={() => window.print()}
                className="w-1/2 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl font-bold shadow-xs cursor-pointer text-xs flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Receipt</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}