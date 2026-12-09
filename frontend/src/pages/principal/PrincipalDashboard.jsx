import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Users,
  GraduationCap,
  Clock,
  Check,
  X,
  Eye,
  Megaphone,
  CalendarClock,
  TrendingUp,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import principalApi from '../../api/principalApi';

export default function PrincipalDashboard({ academicYear = '2026-27' }) {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [summary, setSummary] = useState({
    totalDepartments: 0,
    departmentMeta: '',
    totalFaculty: 0,
    facultyMeta: '',
    totalStudents: 0,
    studentsMeta: '',
    pendingApprovalsCount: 0,
    approvalsMeta: '',
    departmentStrength: [],
    semester1Attendance: null,
    semester3Attendance: null,
    attendanceComparisonText: '',
  });

  const [todayTimetable, setTodayTimetable] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [notices, setNotices] = useState([]);

  const loadDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      const [summaryRes, timetableRes, approvalsRes, noticesRes] = await Promise.all([
        principalApi.getDashboardSummary({ academic_year: academicYear }).catch(() => null),
        principalApi.getTodayTimetable({ academic_year: academicYear }).catch(() => []),
        principalApi
          .getPendingApprovals({ academic_year: academicYear, status: 'pending' })
          .catch(() => []),
        principalApi.getNotices({ academic_year: academicYear, limit: 5 }).catch(() => []),
      ]);

      if (summaryRes) {
        setSummary({
          totalDepartments: Number(summaryRes.total_departments ?? 0),
          departmentMeta: summaryRes.department_meta || '',
          totalFaculty: Number(summaryRes.total_faculty ?? 0),
          facultyMeta: summaryRes.faculty_meta || '',
          totalStudents: Number(summaryRes.total_students ?? 0),
          studentsMeta: summaryRes.students_meta || '',
          pendingApprovalsCount: Number(summaryRes.pending_approvals_count ?? 0),
          approvalsMeta: summaryRes.approvals_meta || '',
          departmentStrength: Array.isArray(summaryRes.department_strength)
            ? summaryRes.department_strength
            : [],
          semester1Attendance:
            summaryRes.semester_1_attendance !== undefined &&
            summaryRes.semester_1_attendance !== null
              ? Number(summaryRes.semester_1_attendance)
              : null,
          semester3Attendance:
            summaryRes.semester_3_attendance !== undefined &&
            summaryRes.semester_3_attendance !== null
              ? Number(summaryRes.semester_3_attendance)
              : null,
          attendanceComparisonText: summaryRes.attendance_comparison_text || '',
        });
      }

      setTodayTimetable(
        Array.isArray(timetableRes) ? timetableRes : timetableRes?.results || []
      );
      setPendingApprovals(
        Array.isArray(approvalsRes) ? approvalsRes : approvalsRes?.results || []
      );
      setNotices(Array.isArray(noticesRes) ? noticesRes : noticesRes?.results || []);
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [academicYear]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  const handleReviewApproval = async (itemId, decision) => {
    if (!itemId || actionLoadingId) return;
    try {
      setActionLoadingId(itemId);
      await principalApi.reviewApproval(itemId, decision);
      setPendingApprovals((prev) => prev.filter((row) => row.id !== itemId));
      setSummary((prev) => ({
        ...prev,
        pendingApprovalsCount: Math.max(0, prev.pendingApprovalsCount - 1),
      }));
    } catch (err) {
      setError(err?.response?.data?.detail || `Could not ${decision} request.`);
    } finally {
      setActionLoadingId(null);
    }
  };

  const maxDeptCount = summary.departmentStrength.reduce(
    (max, d) => Math.max(max, Number(d.student_count || 0)),
    1
  );

  return (
    <div className="space-y-5 pb-10">
      {/* Page Title & Refresh Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Dashboard
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Academic overview for session {academicYear}
          </p>
        </div>

        <button
          type="button"
          onClick={loadDashboardData}
          disabled={loading}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-teal-700 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 text-right truncate">
              {summary.departmentMeta || 'Active departments'}
            </span>
          </div>
          <div>
            <p className="text-2xl font-black text-slate-900">
              {loading ? '—' : summary.totalDepartments}
            </p>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">Total Departments</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 text-right truncate">
              {summary.facultyMeta || 'Teaching staff'}
            </span>
          </div>
          <div>
            <p className="text-2xl font-black text-slate-900">
              {loading ? '—' : summary.totalFaculty}
            </p>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">Total Faculty</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="w-9 h-9 rounded-xl bg-cyan-50 text-cyan-800 flex items-center justify-center">
              <GraduationCap className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 text-right truncate">
              {summary.studentsMeta || 'Enrolled students'}
            </span>
          </div>
          <div>
            <p className="text-2xl font-black text-slate-900">
              {loading ? '—' : summary.totalStudents.toLocaleString()}
            </p>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">Total Students</p>
          </div>
        </div>

        <div
          onClick={() => navigate('/principal/departments')}
          className="bg-white rounded-2xl p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-3 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg truncate">
              {summary.approvalsMeta || 'Awaiting review'}
            </span>
          </div>
          <div>
            <p className="text-2xl font-black text-slate-900">
              {loading ? '—' : summary.pendingApprovalsCount}
            </p>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">Pending Approvals</p>
          </div>
        </div>
      </div>

      {/* Middle Grid: Department Strength, Academic Performance, Today's Timetable & Activities, Pending Approvals */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Department-wise Student Strength */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">Department-wise Student Strength</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Live student distribution by department
              </p>
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-8 text-center">Loading...</p>
            ) : summary.departmentStrength.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                No department strength records available yet.
              </p>
            ) : (
              <div className="space-y-3 pt-1">
                {summary.departmentStrength.map((dept) => {
                  const count = Number(dept.student_count || 0);
                  const pct = Math.min(100, Math.round((count / maxDeptCount) * 100));
                  return (
                    <div key={dept.code || dept.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                        <span className="truncate">{dept.name || dept.code}</span>
                        <span className="font-mono text-slate-900 shrink-0">{count}</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0d7363] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Academic Performance (Semester 1 & Semester 3 Attendance) */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-black text-slate-900">Academic Performance</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Attendance overview for active &amp; enabled semesters
              </p>
            </div>

            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase">Semester 1</p>
                  <p className="text-xs font-semibold text-slate-700 mt-0.5">Average Attendance</p>
                </div>
                <span className="text-lg font-black text-[#085447]">
                  {summary.semester1Attendance !== null
                    ? `${summary.semester1Attendance}%`
                    : '—'}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase">Semester 3</p>
                  <p className="text-xs font-semibold text-slate-700 mt-0.5">Average Attendance</p>
                </div>
                <span className="text-lg font-black text-teal-800">
                  {summary.semester3Attendance !== null
                    ? `${summary.semester3Attendance}%`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {summary.attendanceComparisonText && (
            <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{summary.attendanceComparisonText}</span>
            </div>
          )}
        </div>

        {/* Today's Timetable & College Activities */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Today&apos;s Timetable &amp; College Activities
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Scheduled sessions &amp; campus activities
                </p>
              </div>
              <CalendarClock className="w-4 h-4 text-teal-700 shrink-0" />
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-8 text-center">Loading...</p>
            ) : todayTimetable.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                No timetable slots or activities scheduled for today.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
                {todayTimetable.map((slot, idx) => (
                  <div key={slot.id || idx} className="py-2.5 flex items-start justify-between gap-2.5">
                    <span className="text-[11px] font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md shrink-0">
                      {slot.time_label || slot.start_time || '—'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-800 truncate">
                        {slot.title || slot.subject_name || slot.activity_title}
                      </p>
                      {(slot.subtitle || slot.department_name) && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {slot.subtitle || slot.department_name}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Pending Approvals & Requests */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">Pending Approvals &amp; Requests</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  HOD-approved leaves &amp; HOD registrations awaiting Principal action
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/principal/approvals')}
                className="text-xs font-bold text-[#085447] hover:underline cursor-pointer shrink-0"
              >
                Open Queue →
              </button>
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-8 text-center">Loading...</p>
            ) : pendingApprovals.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                No pending approval requests.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {pendingApprovals.map((req) => (
                  <div
                    key={req.id}
                    className="p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {req.requester_name || req.title || 'Request'}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {req.subtitle || req.category || ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate('/principal/approvals')}
                        className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title="Open in Pending Approvals"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {(req.principal_actionable !== false &&
                        (req.item_type === 'FACULTY_LEAVE' || req.item_type === 'HOD_APPLICATION')) && (
                        <>
                          <button
                            type="button"
                            disabled={actionLoadingId === req.id}
                            onClick={() => handleReviewApproval(req.id, 'approve')}
                            className="p-1.5 rounded-lg bg-[#085447] hover:bg-[#064237] text-white cursor-pointer disabled:opacity-50"
                            title="Approve"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={actionLoadingId === req.id}
                            onClick={() => handleReviewApproval(req.id, 'reject')}
                            className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
                            title="Reject"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Notice Board & Announcements (Events Calendar intentionally omitted) */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-black text-slate-900">Notice Board &amp; Announcements</h3>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/principal/notices')}
              className="text-xs font-bold text-[#085447] hover:underline cursor-pointer"
            >
              Manage Notices →
            </button>
            <button
              type="button"
              onClick={loadDashboardData}
              className="text-xs font-bold text-slate-500 hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-slate-400 py-6 text-center">Loading notices...</p>
        ) : notices.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">
            No notices or announcements published yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {notices.map((notice) => (
              <div
                key={notice.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{notice.title}</p>
                  {notice.posted_by && (
                    <p className="text-[11px] text-slate-500 truncate">{notice.posted_by}</p>
                  )}
                </div>
                {notice.time_ago && (
                  <span className="text-[11px] text-slate-400 shrink-0">{notice.time_ago}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}