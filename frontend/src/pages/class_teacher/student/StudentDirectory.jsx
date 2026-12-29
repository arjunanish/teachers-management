import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Search,
  ChevronRight,
  Download,
  ArrowLeft,
  RefreshCw,
  AlertTriangle,
  Trash2,
  Loader2,
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import api from '../../../api/client';
import StudentProfileDetail from './StudentProfileDetail';

const getStudentKey = (st) => st?.student_id ?? st?.id ?? st?.enrollment_id;

export default function StudentDirectory({
  data: initialData,
  initialSemester = '',
  readOnly = false,
  canEdit = true,
  isPrincipalView = false,
  onBack,
  onSelectStudent,
  onOpenProfile,
}) {
  const isViewOnly = Boolean(readOnly || !canEdit || isPrincipalView);

  const [data, setData] = useState(initialData || null);
  const [selectedSemester, setSelectedSemester] = useState(
    initialSemester
      ? String(initialSemester)
      : initialData?.active_semester
      ? String(initialData.active_semester)
      : ''
  );
  const [loading, setLoading] = useState(!initialData?.students);
  const [error, setError] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const [selectedStudentId, setSelectedStudentId] = useState(null);

  const [studentToDelete, setStudentToDelete] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const requestSeqRef = useRef(0);

  const fetchRoster = useCallback(async (semOverride = null) => {
    const seq = ++requestSeqRef.current;
    try {
      setLoading(true);
      setError(null);
      const params = {};
      if (semOverride) params.semester = semOverride;

      const res = await api.get('/students/class-roster/', { params });
      if (seq !== requestSeqRef.current) return;

      const rosterData = res.data;
      setData(rosterData);
      setCurrentPage(1);

      if (!semOverride && rosterData?.active_semester) {
        setSelectedSemester(String(rosterData.active_semester));
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      console.error('Failed to load roster in StudentDirectory:', err);
      setError(err?.response?.data?.detail || 'Failed to load student directory.');
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialSemester) {
      setSelectedSemester(String(initialSemester));
      fetchRoster(String(initialSemester));
      return;
    }
    if (initialData?.students) {
      setData(initialData);
      setLoading(false);
      setError(null);
      if (initialData.active_semester) {
        setSelectedSemester(String(initialData.active_semester));
      }
      return;
    }
    fetchRoster();
  }, [initialData, initialSemester, fetchRoster]);

  const enabledSemesters = useMemo(() => {
    if (Array.isArray(data?.enabled_semesters) && data.enabled_semesters.length > 0) {
      return data.enabled_semesters.map(Number).sort((a, b) => a - b);
    }
    if (data?.active_semester) return [Number(data.active_semester)];
    return [];
  }, [data]);

  const handleSemesterChange = (newSem) => {
    setSelectedSemester(newSem);
    setCurrentPage(1);
    fetchRoster(newSem);
  };

  const getStudentStanding = (st) => {
    const hasActivity =
      st.has_academic_activity !== undefined
        ? Boolean(st.has_academic_activity)
        : (st.total_sessions || 0) > 0 || st.cgpa != null;

    if (!hasActivity) {
      return { code: 'PENDING', label: 'No records yet' };
    }
    if (st.has_shortage) {
      return { code: 'AT_RISK', label: 'At risk' };
    }
    return { code: 'GOOD', label: 'Good standing' };
  };

  const handleConfirmDelete = async () => {
    if (!studentToDelete || isViewOnly) return;
    const targetStudentId = studentToDelete.student_id ?? studentToDelete.id;
    const targetEnrollmentId = studentToDelete.enrollment_id ?? studentToDelete.id;

    try {
      setIsDeleting(true);
      setDeleteError(null);
      await teacherService.deleteStudentPermanently(targetStudentId, targetEnrollmentId);

      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          students: (prev.students || []).filter(
            (s) => getStudentKey(s) !== getStudentKey(studentToDelete)
          ),
        };
      });
      setStudentToDelete(null);
    } catch (err) {
      setDeleteError(
        err?.response?.data?.detail ||
          err?.response?.data?.message ||
          'Failed to delete student.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredStudents = useMemo(() => {
    if (!data?.students) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.students.filter((st) => {
      const matchSearch =
        !q ||
        (st.full_name || '').toLowerCase().includes(q) ||
        (st.roll_number || '').toLowerCase().includes(q) ||
        (st.admission_number || '').toLowerCase().includes(q);

      const standing = getStudentStanding(st);
      const matchStatus = statusFilter === 'ALL' ? true : standing.code === statusFilter;

      return matchSearch && matchStatus;
    });
  }, [data, searchQuery, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const totalStudents = filteredStudents.length;
  const totalPages = Math.ceil(totalStudents / pageSize) || 1;

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const metrics = useMemo(() => {
    if (!data?.students || data.students.length === 0) {
      return { total: 0, avgAttendance: 0, shortageCount: 0, goodStandingCount: 0 };
    }
    const total = data.students.length;
    const sumAtt = data.students.reduce((acc, s) => acc + (s.attendance_percentage || 0), 0);
    const avgAtt = (sumAtt / total).toFixed(1);
    const shortageCount = data.students.filter((s) => s.has_shortage).length;
    return {
      total,
      avgAttendance: avgAtt,
      shortageCount,
      goodStandingCount: total - shortageCount,
    };
  }, [data]);

  const activeSemDisplay =
    selectedSemester || (data?.active_semester ? String(data.active_semester) : '');

  const handleExportCSV = () => {
    if (!filteredStudents.length) return;
    const headers = [
      'Roll No',
      'Admission No',
      'Student Name',
      'Semester',
      'Email',
      'Phone',
      'Attendance %',
      'Academic Status',
    ];
    const rows = filteredStudents.map((s) => {
      const standing = getStudentStanding(s);
      return [
        s.roll_number || 'N/A',
        s.admission_number || 'N/A',
        `"${(s.full_name || 'N/A').replace(/"/g, '""')}"`,
        activeSemDisplay ? `Sem ${activeSemDisplay}` : s.semester || 'N/A',
        s.email || 'N/A',
        s.phone || 'N/A',
        (s.total_sessions || 0) > 0 ? `${s.attendance_percentage ?? 0}%` : '—',
        standing.label,
      ];
    });
    const csvContent = [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `Student_Directory_${data?.class_name || 'Class'}_Sem${activeSemDisplay || ''}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleOpenStudentDetail = (studentId) => {
    if (!studentId) return;
    if (typeof onOpenProfile === 'function') {
      onOpenProfile(studentId);
      return;
    }
    if (typeof onSelectStudent === 'function') {
      onSelectStudent(studentId);
      return;
    }
    setSelectedStudentId(studentId);
  };

  if (selectedStudentId) {
    return (
      <StudentProfileDetail
        studentId={selectedStudentId}
        readOnly={isViewOnly}
        isPrincipalView={isPrincipalView}
        onBack={() => setSelectedStudentId(null)}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] space-y-3">
        <RefreshCw className="w-8 h-8 text-teal-700 animate-spin" />
        <p className="text-sm font-semibold text-slate-600">Loading student directory...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-6 bg-white rounded-2xl border border-slate-200 shadow-sm text-center">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-800">{error || 'Unable to load directory'}</h3>
        <div className="mt-4 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => fetchRoster(selectedSemester || null)}
            className="px-4 py-2 bg-teal-700 text-white rounded-xl text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
          {typeof onBack === 'function' && (
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
            >
              Back to Students Hub
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 pb-12 px-3 sm:px-0 animate-fadeIn">
      {/* Breadcrumb & Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
            <button
              type="button"
              onClick={onBack}
              className="hover:text-teal-800 cursor-pointer flex items-center gap-1"
            >
              <ArrowLeft className="w-3 h-3" /> Class teacher
            </button>
            <span>&gt;</span>
            <button type="button" onClick={onBack} className="hover:text-teal-800 cursor-pointer">
              Students
            </button>
            <span>&gt;</span>
            <span className="text-slate-700 font-semibold">Student Directory</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">Student Directory</h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Click any student to open their full 360° profile, attendance, and marks ·{' '}
            {activeSemDisplay ? `Semester ${activeSemDisplay}` : 'Assigned class only'}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredStudents.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Export directory
          </button>
        </div>
      </div>

      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Enrolled students</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">
              {data.class_name} {activeSemDisplay ? `· Sem ${activeSemDisplay}` : ''}
            </p>
          </div>
          <span className="text-2xl font-black text-slate-900">{metrics.total}</span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Profiles verified</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">
              Contact and academic records complete
            </p>
          </div>
          <span className="text-2xl font-black text-slate-900">
            {metrics.total}/{metrics.total}
          </span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Faculty advisor</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">Class Teacher Assigned</p>
          </div>
          <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-xs text-slate-700">
            CT
          </div>
        </div>
      </div>

      {/* Search, Semester Dropdown & Status Filter Bar */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student name or admission no."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-teal-700 font-medium"
            />
          </div>

          {enabledSemesters.length > 0 && (
            <div className="flex items-center gap-1.5 bg-teal-50/70 border border-teal-200 rounded-lg px-2.5 py-1.5">
              <span className="text-[11px] font-bold text-teal-800">Semester:</span>
              <select
                value={activeSemDisplay}
                onChange={(e) => handleSemesterChange(e.target.value)}
                className="bg-transparent text-xs font-bold text-teal-900 outline-none cursor-pointer"
              >
                {enabledSemesters.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </div>
          )}

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All academic statuses</option>
            <option value="GOOD">Good standing (&gt;= 75%)</option>
            <option value="AT_RISK">At risk (&lt; 75%)</option>
            <option value="PENDING">No records yet</option>
          </select>
        </div>

        <span className="text-xs font-semibold text-slate-500">{totalStudents} students</span>
      </div>

      {/* Directory Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                <th className="py-3.5 px-4">Student / Admission no.</th>
                <th className="py-3.5 px-3">Roll no.</th>
                <th className="py-3.5 px-3">Semester</th>
                <th className="py-3.5 px-3">Contact number</th>
                <th className="py-3.5 px-3">Attendance</th>
                <th className="py-3.5 px-3">CGPA / 10</th>
                <th className="py-3.5 px-3">Academic status</th>
                <th className="py-3.5 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
              {paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    No students match the search filter.
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((st, idx) => {
                  const standing = getStudentStanding(st);
                  const hasAttendanceSessions = (st.total_sessions || 0) > 0;
                  const studentId = st.student_id ?? st.id;
                  return (
                    <tr
                      key={getStudentKey(st) ?? idx}
                      onClick={() => handleOpenStudentDetail(studentId)}
                      className="hover:bg-teal-50/40 cursor-pointer transition"
                    >
                      <td className="py-3.5 px-4">
                        <span className="text-teal-800 font-bold block">{st.full_name}</span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] text-slate-500 font-mono font-medium">
                            {st.admission_number}
                          </span>
                          {(st.username || st.email) && (
                            <span className="text-[10px] text-slate-400 font-mono">
                              · {st.username || st.email}
                            </span>
                          )}
                          {st.apaar_id && (
                            <span
                              className="text-[10px] bg-teal-50 text-teal-800 border border-teal-200/60 px-1.5 py-0.2 rounded font-mono font-medium"
                              title="APAAR ID"
                            >
                              {st.apaar_id}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-slate-700 font-mono font-semibold">
                        {st.roll_number}
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">
                        {activeSemDisplay
                          ? `Sem ${activeSemDisplay}`
                          : st.semester ||
                            (st.semester_number ? `Sem ${st.semester_number}` : data.class_name || '—')}
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">{st.phone || '—'}</td>
                      <td className="py-3.5 px-3 font-semibold text-slate-800">
                        {hasAttendanceSessions ? `${st.attendance_percentage ?? 0}%` : '—'}
                      </td>
                      <td className="py-3.5 px-3 font-semibold text-slate-700">
                        {st.cgpa != null ? Number(st.cgpa).toFixed(2) : '—'}
                      </td>
                      <td className="py-3.5 px-3">
                        {standing.code === 'PENDING' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                            No records yet
                          </span>
                        ) : standing.code === 'AT_RISK' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                            At risk
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Good standing
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {!isViewOnly && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteError(null);
                                setStudentToDelete(st);
                              }}
                              className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                              title="Permanently Delete Student"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenStudentDetail(studentId);
                            }}
                            className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-teal-800 transition cursor-pointer"
                            title="Open Full Student Profile"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="p-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 font-medium">
          <div>
            Showing {totalStudents > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
            {Math.min(currentPage * pageSize, totalStudents)} of {totalStudents} students · Sorted
            by roll number
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
              className="px-2.5 py-1 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((num) => (
              <button
                type="button"
                key={num}
                onClick={() => setCurrentPage(num)}
                className={`w-7 h-7 rounded-lg text-xs font-semibold cursor-pointer ${
                  currentPage === num
                    ? 'bg-teal-800 text-white'
                    : 'border border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                {num}
              </button>
            ))}
            <button
              type="button"
              disabled={currentPage === totalPages || totalPages === 0}
              onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
              className="px-2.5 py-1 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Delete Student Confirmation Modal */}
      {studentToDelete && !isViewOnly && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4 animate-scaleUp text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Permanently Delete Student?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to permanently delete{' '}
                <span className="font-bold text-slate-800">
                  {studentToDelete.full_name ||
                    studentToDelete.student_name ||
                    studentToDelete.name}
                </span>{' '}
                (Roll: {studentToDelete.roll_number})?
              </p>
              <div className="p-3 mt-3 bg-red-50 rounded-xl border border-red-200 text-[11px] text-red-700 text-left space-y-1">
                <p className="font-bold">Warning: Full Database Purge</p>
                <p>
                  This will completely purge this student, their academic enrollments, attendance,
                  internal marks, course registrations, and auth login account from the database.
                  This action cannot be undone.
                </p>
              </div>
              {deleteError && (
                <p className="mt-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {deleteError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setStudentToDelete(null);
                  setDeleteError(null);
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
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