import React, { useState, useEffect } from 'react';
import {
  UserCheck,
  CheckCircle2,
  XCircle,
  Loader2,
  Building2,
  Clock,
  RefreshCw,
  AlertCircle,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { principalService } from '../../api/principalService';

export default function PrincipalHODs() {
  const [hodList, setHodList] = useState([]);
  const [pendingList, setPendingList] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedDepts, setSelectedDepts] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Add Department Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [deptForm, setDeptForm] = useState({
    name: '',
    code: '',
    description: '',
    department_type: 'STANDARD',
  });
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadAll = async () => {
    try {
      setLoading(true);
      setFeedback({ type: '', message: '' });
      const [hods, pending, depts] = await Promise.all([
        principalService.getHODs().catch(() => []),
        principalService.getPendingHODs().catch(() => []),
        principalService.getDepartments().catch(() => []),
      ]);

      const validHods = Array.isArray(hods) ? hods : hods?.departments || [];
      const validPending =
        Array.isArray(pending) && pending.length > 0
          ? pending
          : Array.isArray(hods?.pending_hod_applications)
          ? hods.pending_hod_applications
          : Array.isArray(pending)
          ? pending
          : [];
      const validDepts = Array.isArray(depts) ? depts.filter((d) => d.is_active !== false) : [];

      setHodList(validHods);
      setPendingList(validPending);
      setDepartments(validDepts);

      if (validDepts.length > 0) {
        const init = {};
        validPending.forEach((p) => {
          init[p.id] = p.requested_department_id || validDepts[0].id;
        });
        setSelectedDepts(init);
      }
    } catch (err) {
      console.error('Failed to load HODs', err);
      setFeedback({ type: 'error', message: 'Failed to load HOD management data.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateDepartment = async (e) => {
    e.preventDefault();
    setModalError('');

    if (!deptForm.name.trim() || !deptForm.code.trim()) {
      setModalError('Department Name and Code are required.');
      return;
    }

    try {
      setModalLoading(true);
      await principalService.createDepartment({
        name: deptForm.name.trim(),
        code: deptForm.code.trim().toUpperCase(),
        description: deptForm.description.trim(),
        department_type: deptForm.department_type,
        is_language_department: deptForm.department_type !== 'STANDARD',
      });
      setShowAddModal(false);
      setDeptForm({ name: '', code: '', description: '', department_type: 'STANDARD' });
      setFeedback({
        type: 'success',
        message: `Department '${deptForm.code.trim().toUpperCase()}' created successfully.`,
      });
      await loadAll();
    } catch (err) {
      setModalError(err.response?.data?.detail || 'Failed to create department.');
    } finally {
      setModalLoading(false);
    }
  };

  const handleApprove = async (cand) => {
    const deptId = selectedDepts[cand.id];
    if (!deptId) {
      alert('Please assign a department.');
      return;
    }
    try {
      setActionId(cand.id);
      const res = await principalService.approveHOD(cand.id, deptId);
      setFeedback({ type: 'success', message: res.message || 'HOD approved and assigned.' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to approve HOD.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (cand) => {
    const reason = window.prompt(`Enter rejection reason for ${cand.username}:`);
    if (!reason) return;
    try {
      setActionId(cand.id);
      await principalService.rejectHOD(cand.id, reason);
      setFeedback({ type: 'success', message: `HOD candidate ${cand.username} rejected.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to reject HOD.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handleRemoveHOD = async (departmentId, deptName) => {
    if (
      !window.confirm(
        `Are you sure you want to revoke the active HOD appointment for ${deptName}?`
      )
    ) {
      return;
    }
    try {
      setActionId(`remove-${departmentId}`);
      await principalService.removeHOD(departmentId);
      setFeedback({ type: 'success', message: `Active HOD for ${deptName} has been revoked.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to remove HOD.',
      });
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-6 pb-12 animate-fadeIn">
      {/* Top Banner, Add Department & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Head of Department Governance</h2>
          <p className="text-xs text-slate-400">
            Department assignments and candidate approval queue
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#128073] hover:bg-[#0d695e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Department</span>
          </button>
          <button
            onClick={loadAll}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-2xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback.message && (
        <div
          className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{feedback.message}</span>
        </div>
      )}

      {/* 1. Pending Registrations */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600" />
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Pending HOD Registration Queue ({pendingList.length})
            </h3>
          </div>
        </div>

        {pendingList.length === 0 ? (
          <p className="py-6 text-center text-slate-400 text-xs">No pending HOD applications.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                  <th className="pb-2">Candidate</th>
                  <th className="pb-2">Username / Contact</th>
                  <th className="pb-2">Requested Dept</th>
                  <th className="pb-2">Assign Department</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingList.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 font-bold text-slate-900">
                      {c.first_name ? `${c.first_name} ${c.last_name || ''}` : c.username}
                    </td>
                    <td className="py-3 text-slate-500">
                      <div>{c.username}</div>
                      <div className="text-[10px] text-slate-400">{c.email}</div>
                    </td>
                    <td className="py-3">
                      {c.requested_department_name ? (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            c.is_english_department
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : c.is_language_department
                              ? 'bg-purple-50 text-purple-700 border border-purple-200'
                              : 'bg-teal-50 text-teal-700 border border-teal-200'
                          }`}
                        >
                          {c.requested_department_name} ({c.requested_department_code})
                          {c.is_english_department
                            ? ' · Comm. Eng & Literature'
                            : c.is_second_language_department
                            ? ' · HOD + Subject Teacher'
                            : ''}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[10px] italic">Unspecified</span>
                      )}
                    </td>
                    <td className="py-3">
                      <select
                        value={selectedDepts[c.id] || ''}
                        onChange={(e) =>
                          setSelectedDepts({ ...selectedDepts, [c.id]: e.target.value })
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-semibold outline-none"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.code})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => handleReject(c)}
                        disabled={actionId === c.id}
                        className="px-2.5 py-1 border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                      >
                        Reject
                      </button>
                      <button
                        onClick={() => handleApprove(c)}
                        disabled={actionId === c.id}
                        className="px-3 py-1 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-xs font-bold transition inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        {actionId === c.id && <Loader2 className="w-3 h-3 animate-spin" />}
                        Approve &amp; Assign
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. Department-Wise Active HOD Directory */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-teal-700" />
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Department HOD Roster ({hodList.length} Departments)
            </h3>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {hodList.map((item) => (
            <div
              key={item.department_id}
              className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 flex flex-col justify-between space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-bold text-teal-800 tracking-wider uppercase font-mono">
                      {item.department_code}
                    </span>
                    {item.is_english_department && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        BA Comm. Eng &amp; Lit
                      </span>
                    )}
                    {!item.is_english_department && item.is_language_department && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                        Second Language · Subject Teacher
                      </span>
                    )}
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 leading-tight mt-0.5">
                    {item.department_name}
                  </h4>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-white border border-slate-200 text-slate-600 shrink-0">
                  {item.total_teachers ?? 0} Faculty
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200/60">
                {item.hod ? (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold flex items-center justify-center text-xs shrink-0">
                        {(item.hod.full_name || item.hod.username || 'HD')
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">
                          {item.hod.full_name || item.hod.username}
                        </p>
                        <p className="text-[10px] text-slate-400 truncate">{item.hod.email}</p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleRemoveHOD(item.department_id, item.department_name)}
                      disabled={actionId === `remove-${item.department_id}`}
                      title="Revoke active HOD"
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition shrink-0 cursor-pointer"
                    >
                      {actionId === `remove-${item.department_id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs text-amber-700 font-semibold py-1">
                    <span>No active HOD assigned</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Add Department Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl border border-slate-100 animate-scaleUp">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Add New Department</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <p className="text-xs text-rose-600 font-semibold bg-rose-50 p-2.5 rounded-lg border border-rose-100">
                {modalError}
              </p>
            )}

            <form onSubmit={handleCreateDepartment} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Department of Physics"
                  value={deptForm.name}
                  onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Department Code *</label>
                <input
                  type="text"
                  placeholder="e.g. PHY"
                  value={deptForm.code}
                  onChange={(e) =>
                    setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })
                  }
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Department Classification
                </label>
                <select
                  value={deptForm.department_type}
                  onChange={(e) => setDeptForm({ ...deptForm, department_type: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                >
                  <option value="STANDARD">Standard Academic Department</option>
                  <option value="ENGLISH">
                    Department of English (BA Comm. English &amp; BA Literature)
                  </option>
                  <option value="SECOND_LANGUAGE">
                    Second Language (Malayalam / Hindi / Arabic · Subject Teacher Linked)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Academic scope, degree offerings..."
                  value={deptForm.description}
                  onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl font-bold text-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalLoading}
                  className="px-4 py-2 bg-[#128073] hover:bg-[#0d695e] text-white rounded-xl font-bold transition disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {modalLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create Department</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
