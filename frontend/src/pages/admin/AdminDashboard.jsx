import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  UserCheck,
  Loader2,
  RefreshCw,
  AlertCircle,
  Building2,
  CalendarRange,
  ArrowRight,
  Layers,
  CheckCircle2,
  UserPlus,
  X,
  Eye,
  EyeOff,
} from 'lucide-react';
import { adminService } from '../../api/adminService';
import api from '../../api/client';

export default function AdminDashboard() {
  const [principals, setPrincipals] = useState([]);
  const [registeredPrincipals, setRegisteredPrincipals] = useState([]);
  const [batchStats, setBatchStats] = useState({ total: 0, activeSemesters: 0 });
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingPrincipal, setCreatingPrincipal] = useState(false);
  const [createError, setCreateError] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [principalForm, setPrincipalForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    username: '',
    phone_number: '',
    employee_id: '',
    designation: 'Principal',
    qualification: '',
    password: '',
    confirm_password: '',
  });

  const loadDashboardData = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });
      const [pendingList, allPrincipalsList, batchRes] = await Promise.all([
        adminService.getPendingPrincipals().catch(() => []),
        adminService.getPrincipals().catch(() => []),
        api.get('/academics/admin-batches/?show_archived=false').catch(() => ({ data: { batches: [] } })),
      ]);

      setPrincipals(pendingList || []);
      setRegisteredPrincipals(allPrincipalsList || []);

      const batches = batchRes.data?.batches || [];
      const activeSemCount = batches.reduce(
        (acc, b) => acc + (b.active_semesters?.length || 0),
        0
      );
      setBatchStats({
        total: batches.length,
        activeSemesters: activeSemCount,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err.response?.data?.detail ||
          'Failed to load Admin Dashboard data. Ensure you are logged in as ADMIN.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
  }, []);

  const handleCreatePrincipal = async (e) => {
    e.preventDefault();
    setCreateError('');
    if (principalForm.password !== principalForm.confirm_password) {
      setCreateError('Passwords do not match.');
      return;
    }
    if (principalForm.password.length < 8) {
      setCreateError('Initial password must be at least 8 characters.');
      return;
    }

    try {
      setCreatingPrincipal(true);
      const res = await adminService.createPrincipal({
        first_name: principalForm.first_name.trim(),
        last_name: principalForm.last_name.trim(),
        email: principalForm.email.trim().toLowerCase(),
        username: principalForm.username.trim() || principalForm.email.trim().toLowerCase(),
        phone_number: principalForm.phone_number.trim(),
        employee_id: principalForm.employee_id.trim(),
        designation: principalForm.designation.trim() || 'Principal',
        qualification: principalForm.qualification.trim(),
        password: principalForm.password,
        confirm_password: principalForm.confirm_password,
      });
      setShowCreateModal(false);
      setPrincipalForm({
        first_name: '',
        last_name: '',
        email: '',
        username: '',
        phone_number: '',
        employee_id: '',
        designation: 'Principal',
        qualification: '',
        password: '',
        confirm_password: '',
      });
      setFeedback({
        type: 'success',
        message:
          res?.message ||
          'Principal account registered and activated. They can sign in and change their password anytime.',
      });
      await loadDashboardData();
    } catch (err) {
      const resData = err?.response?.data;
      if (typeof resData === 'string') setCreateError(resData);
      else if (resData?.detail) setCreateError(resData.detail);
      else if (resData && typeof resData === 'object') {
        const firstKey = Object.keys(resData)[0];
        const firstVal = resData[firstKey];
        setCreateError(
          `${firstKey.replace(/_/g, ' ')}: ${Array.isArray(firstVal) ? firstVal.join(' ') : String(firstVal)}`
        );
      } else {
        setCreateError('Failed to register Principal account.');
      }
    } finally {
      setCreatingPrincipal(false);
    }
  };

  const handleApprove = async (pk, username) => {
    try {
      setActionId(pk);
      await adminService.approvePrincipal(pk);
      setFeedback({
        type: 'success',
        message: `Principal account '${username}' approved successfully. They can now log in and approve HODs.`,
      });
      setPrincipals((prev) => prev.filter((p) => p.id !== pk));
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.message || err.response?.data?.detail || 'Approval request failed.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (pk, username) => {
    const reason = prompt(
      `Enter rejection reason for '${username}':`,
      'Credentials could not be verified.'
    );
    if (!reason) return;

    try {
      setActionId(pk);
      await adminService.rejectPrincipal(pk, reason);
      setFeedback({
        type: 'success',
        message: `Principal account '${username}' rejected.`,
      });
      setPrincipals((prev) => prev.filter((p) => p.id !== pk));
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.message || err.response?.data?.detail || 'Rejection request failed.',
      });
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto p-6 space-y-6 animate-fadeIn pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <span className="text-[11px] font-bold text-teal-700 uppercase tracking-wider">
            Institutional Governance Overview
          </span>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-0.5">
            System Admin Dashboard
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Verify College Principal registrations and control academic admission batches & FYUGP semesters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setCreateError('');
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0d5c54] hover:bg-[#094740] text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Register Principal</span>
          </button>

          <button
            type="button"
            onClick={loadDashboardData}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-700 transition disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500">Pending Principal Approvals</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{principals.length}</p>
            <p className="text-[11px] text-amber-600 font-medium mt-0.5">
              {principals.length > 0 ? 'Action required' : 'All verified'}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <UserCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500">Active Admission Batches</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{batchStats.total}</p>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">
              {batchStats.activeSemesters} concurrent active semester(s)
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <Link
          to="/admin/semester-control"
          className="bg-gradient-to-br from-slate-900 to-slate-800 p-5 rounded-2xl text-white shadow-sm hover:shadow-md transition flex flex-col justify-between group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-teal-400">
              Quick Action
            </span>
            <CalendarRange className="w-5 h-5 text-teal-400" />
          </div>
          <div className="mt-3 flex items-center justify-between">
            <div>
              <p className="text-sm font-bold">Semester & Batch Control</p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Activate semesters or create new batch
              </p>
            </div>
            <ArrowRight className="w-4 h-4 text-teal-400 group-hover:translate-x-1 transition-transform" />
          </div>
        </Link>
      </div>

      {/* Feedback Banner */}
      {feedback.message && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Pending Principal Registrations Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Principal Account Verification Queue
            </h2>
            <p className="text-xs text-slate-500">
              Once approved, the Principal can verify HOD registrations across departments.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
            {principals.length} pending
          </span>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center items-center text-slate-400 gap-2 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Loading registration requests...</span>
          </div>
        ) : principals.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs space-y-1.5 border border-dashed border-slate-200 rounded-xl">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No Pending Principal Accounts</p>
            <p className="text-[11px] text-slate-500">
              All registered Principal accounts have been verified.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                  <th className="py-3">Candidate Name</th>
                  <th className="py-3">Username</th>
                  <th className="py-3">Email</th>
                  <th className="py-3">Registered On</th>
                  <th className="py-3 text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {principals.map((p) => {
                  const candidateName =
                    p.full_name ||
                    `${p.first_name || ''} ${p.last_name || ''}`.trim() ||
                    p.username;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 font-bold text-slate-900">{candidateName}</td>
                      <td className="py-3.5 font-mono text-slate-600">{p.username}</td>
                      <td className="py-3.5 text-slate-600">{p.email}</td>
                      <td className="py-3.5 text-slate-400">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : 'Recent'}
                      </td>
                      <td className="py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={actionId === p.id}
                          onClick={() => handleReject(p.id, p.username)}
                          className="px-3 py-1.5 bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-xl text-xs font-bold disabled:opacity-50 transition cursor-pointer"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={actionId === p.id}
                          onClick={() => handleApprove(p.id, p.username)}
                          className="px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shadow-2xs disabled:opacity-50 inline-flex items-center gap-1.5 transition cursor-pointer"
                        >
                          {actionId === p.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          )}
                          <span>Approve Principal</span>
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
      {/* Registered Principal Accounts */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Registered Principal Accounts
            </h2>
            <p className="text-xs text-slate-500">
              Active Principal accounts provisioned by System Admin. Principals can log in immediately and change their password from My Profile.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200">
            {registeredPrincipals.length} Principal{registeredPrincipals.length === 1 ? '' : 's'}
          </span>
        </div>

        {loading ? (
          <div className="py-8 flex justify-center items-center text-slate-400 gap-2 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Loading Principal accounts...</span>
          </div>
        ) : registeredPrincipals.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-xs space-y-2 border border-dashed border-slate-200 rounded-xl">
            <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No Principal Accounts Provisioned Yet</p>
            <p className="text-[11px] text-slate-500">
              Click &ldquo;Register Principal&rdquo; above to create an active Principal account.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                  <th className="py-3">Name</th>
                  <th className="py-3">Email / Username</th>
                  <th className="py-3">Phone</th>
                  <th className="py-3">Designation / Qual.</th>
                  <th className="py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {registeredPrincipals.map((rp) => (
                  <tr key={rp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 font-bold text-slate-900">{rp.full_name}</td>
                    <td className="py-3 text-slate-600">
                      <div>{rp.email}</div>
                      <div className="text-[10.5px] font-mono text-slate-400">{rp.username}</div>
                    </td>
                    <td className="py-3 text-slate-600">{rp.phone_number || '—'}</td>
                    <td className="py-3 text-slate-600">
                      {rp.designation || 'Principal'}
                      {rp.qualification ? ` · ${rp.qualification}` : ''}
                    </td>
                    <td className="py-3 text-right">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${
                          rp.account_status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {rp.account_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Register Principal Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#0d5c54]" />
                <h3 className="text-base font-black text-slate-900">Register Principal Account</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreatePrincipal} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">First Name *</label>
                  <input
                    type="text"
                    required
                    value={principalForm.first_name}
                    onChange={(e) => setPrincipalForm({ ...principalForm, first_name: e.target.value })}
                    placeholder="e.g. Dr. Rajan"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Last Name</label>
                  <input
                    type="text"
                    value={principalForm.last_name}
                    onChange={(e) => setPrincipalForm({ ...principalForm, last_name: e.target.value })}
                    placeholder="e.g. Nair"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Institutional Email *</label>
                  <input
                    type="email"
                    required
                    value={principalForm.email}
                    onChange={(e) => setPrincipalForm({ ...principalForm, email: e.target.value })}
                    placeholder="principal@chmm.edu"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={principalForm.phone_number}
                    onChange={(e) => setPrincipalForm({ ...principalForm, phone_number: e.target.value })}
                    placeholder="9876543210"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Employee ID (Optional)</label>
                  <input
                    type="text"
                    value={principalForm.employee_id}
                    onChange={(e) => setPrincipalForm({ ...principalForm, employee_id: e.target.value })}
                    placeholder="PRIN-001"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Qualifications (Optional)</label>
                  <input
                    type="text"
                    value={principalForm.qualification}
                    onChange={(e) => setPrincipalForm({ ...principalForm, qualification: e.target.value })}
                    placeholder="Ph.D., M.Sc."
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Initial Password *</label>
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={principalForm.password}
                      onChange={(e) => setPrincipalForm({ ...principalForm, password: e.target.value })}
                      placeholder="Min. 8 characters"
                      className="w-full px-3 py-2 pr-8 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Confirm Password *</label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={principalForm.confirm_password}
                    onChange={(e) =>
                      setPrincipalForm({ ...principalForm, confirm_password: e.target.value })
                    }
                    placeholder="Repeat password"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingPrincipal}
                  className="px-4 py-2 rounded-xl bg-[#0d5c54] hover:bg-[#094740] text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {creatingPrincipal && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create Principal</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}