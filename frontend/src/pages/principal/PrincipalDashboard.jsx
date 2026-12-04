import React, { useState, useEffect } from 'react';
import {
  Building2,
  UserCheck,
  Users,
  GraduationCap,
  BookOpen,
  Layers,
  AlertCircle,
  ArrowUpRight,
  ShieldCheck,
  Loader2,
  Megaphone,
  Send,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { principalService } from '../../api/principalService';
import apiClient from '../../api/client';

export default function PrincipalDashboard() {
  const [counts, setCounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [officialNotices, setOfficialNotices] = useState([]);
  const [noticeForm, setNoticeForm] = useState({
    title: '',
    message: '',
    priority: 'NORMAL',
    due_date: '',
    is_pinned: true,
  });
  const [publishingNotice, setPublishingNotice] = useState(false);
  const [noticeFeedback, setNoticeFeedback] = useState({ type: '', text: '' });

  const loadOfficialNotices = async () => {
    try {
      const res = await apiClient.get('/notifications/', { params: { scope: 'manage' } });
      const list = Array.isArray(res.data) ? res.data : res.data?.results || [];
      setOfficialNotices(list);
    } catch {
      setOfficialNotices([]);
    }
  };

  useEffect(() => {
    const fetchStats = async () => {
      try {
        setLoading(true);
        const [res] = await Promise.all([
          principalService.getDashboardSummary(),
          loadOfficialNotices(),
        ]);
        setCounts(res.counts || {});
      } catch (err) {
        console.error('Failed to load principal dashboard stats', err);
      } finally {
        setLoading(false);
      }
    };
    fetchStats();
  }, []);

  const handlePublishOfficialNotice = async (e) => {
    e.preventDefault();
    if (!noticeForm.title.trim() || !noticeForm.message.trim()) return;
    try {
      setPublishingNotice(true);
      setNoticeFeedback({ type: '', text: '' });
      await apiClient.post('/notifications/create-notice/', {
        title: noticeForm.title.trim(),
        message: noticeForm.message.trim(),
        priority: noticeForm.priority,
        due_date: noticeForm.due_date || null,
        is_pinned: noticeForm.is_pinned,
        target_audience: 'COLLEGE_ALL',
        recipient_groups: ['COLLEGE_ALL'],
        status: 'PUBLISHED',
      });
      setNoticeForm({
        title: '',
        message: '',
        priority: 'NORMAL',
        due_date: '',
        is_pinned: true,
      });
      setNoticeFeedback({ type: 'success', text: 'Official college notice broadcast to all portals.' });
      await loadOfficialNotices();
    } catch (err) {
      setNoticeFeedback({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to broadcast official notice.',
      });
    } finally {
      setPublishingNotice(false);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-slate-400 gap-2 text-xs">
        <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
        <span>Loading institutional overview...</span>
      </div>
    );
  }

  const statCards = [
    { label: 'Active Departments', value: counts?.departments ?? 0, icon: Building2, color: 'text-teal-700 bg-teal-50', link: '/principal/departments' },
    { label: 'Assigned HODs', value: counts?.hods ?? 0, icon: UserCheck, color: 'text-sky-700 bg-sky-50', link: '/principal/hods' },
    { label: 'College Faculty', value: counts?.faculty ?? 0, icon: Users, color: 'text-indigo-700 bg-indigo-50', link: '/principal/faculty' },
    { label: 'Enrolled Students', value: counts?.students ?? 0, icon: GraduationCap, color: 'text-emerald-700 bg-emerald-50', link: '/principal/students' },
    { label: 'Active Courses', value: counts?.courses ?? 0, icon: BookOpen, color: 'text-amber-700 bg-amber-50' },
    { label: 'Active Batches / Classes', value: counts?.classes ?? 0, icon: Layers, color: 'text-rose-700 bg-rose-50' },
  ];

  return (
    <div className="max-w-[1600px] mx-auto space-y-6">
      {/* Alert Banner if Approvals Pending */}
      {((counts?.pending_hods || 0) > 0 || (counts?.pending_teachers || 0) > 0) && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between text-xs">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <p className="font-bold text-amber-900">Administrative Actions Pending</p>
              <p className="text-amber-700">
                You have {counts?.pending_hods || 0} HOD candidates and {counts?.pending_teachers || 0} teachers awaiting department verification.
              </p>
            </div>
          </div>
          <Link
            to="/principal/hods"
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold transition flex items-center gap-1 shadow-xs"
          >
            Review HODs <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {statCards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col justify-between"
            >
              <div className="flex items-center justify-between mb-2">
                <div className={`w-8 h-8 rounded-xl ${c.color} flex items-center justify-center`}>
                  <Icon className="w-4 h-4" />
                </div>
                {c.link && (
                  <Link to={c.link} className="text-slate-300 hover:text-teal-700 transition">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
              <div>
                <h3 className="text-2xl font-black text-slate-800 leading-none">{c.value}</h3>
                <p className="text-[11px] font-semibold text-slate-400 mt-1 truncate">{c.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* College Directives & Operational Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Department Governance</h3>
              <p className="text-[11px] text-slate-400">Head of Department assignment protocol</p>
            </div>
            <Link to="/principal/hods" className="text-xs font-bold text-teal-700 hover:text-teal-800 flex items-center gap-0.5">
              Manage HODs <ArrowUpRight className="w-3 h-3" />
            </Link>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            The institution enforces strict single-tenure department governance: every academic department is led by a single active Head of Department appointed by the Principal. Tenures preserve historical audit records automatically upon re-assignment.
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Access & Database Integrity</h3>
              <p className="text-[11px] text-slate-400">Active PostgreSQL Role Architecture</p>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
              Enforced
            </span>
          </div>
          <ul className="text-xs text-slate-600 space-y-1.5">
            <li className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Atomic transactions prevent concurrent double-active assignments.</span>
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>JWT SimpleToken validation prevents unapproved HODs from accessing dashboards.</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Official College Notice Dispatch */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <Megaphone className="w-3.5 h-3.5 text-teal-700" />
                Broadcast Official College Notice
              </h3>
              <p className="text-[11px] text-slate-400">
                Appears in Subject Teacher, Class Teacher, HOD, and Student Notices & Dashboards
              </p>
            </div>
          </div>

          {noticeFeedback.text && (
            <div
              className={`px-3 py-2 rounded-lg text-xs font-semibold ${
                noticeFeedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              {noticeFeedback.text}
            </div>
          )}

          <form onSubmit={handlePublishOfficialNotice} className="space-y-2.5">
            <input
              type="text"
              required
              value={noticeForm.title}
              onChange={(e) => setNoticeForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Official Notice Title"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <textarea
              rows={3}
              required
              value={noticeForm.message}
              onChange={(e) => setNoticeForm((f) => ({ ...f, message: e.target.value }))}
              placeholder="Circular message for faculty and students..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={noticeForm.priority}
                onChange={(e) => setNoticeForm((f) => ({ ...f, priority: e.target.value }))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="NORMAL">Normal</option>
                <option value="URGENT">Urgent</option>
                <option value="EVENT">Event / Deadline</option>
              </select>
              <input
                type="date"
                value={noticeForm.due_date}
                onChange={(e) => setNoticeForm((f) => ({ ...f, due_date: e.target.value }))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={noticeForm.is_pinned}
                  onChange={(e) => setNoticeForm((f) => ({ ...f, is_pinned: e.target.checked }))}
                  className="rounded border-slate-300 text-teal-700"
                />
                Pin circular
              </label>
              <button
                type="submit"
                disabled={publishingNotice}
                className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {publishingNotice ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Broadcast Notice
              </button>
            </div>
          </form>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Recent Official Notices</h3>
              <p className="text-[11px] text-slate-400">Latest institution-wide circulars</p>
            </div>
            <span className="text-[11px] font-bold text-slate-400">{officialNotices.length}</span>
          </div>
          {officialNotices.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No college circulars published yet.</p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {officialNotices.slice(0, 6).map((n) => (
                <div key={n.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 truncate">{n.title}</span>
                    <span className="text-[10px] font-semibold text-teal-700 shrink-0">
                      {n.created_at_formatted || n.created_at?.slice(0, 10)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
