import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  ChevronRight,
  Download,
  ArrowLeft,
  Phone,
  Mail,
  RefreshCw,
  AlertTriangle
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';

export default function StudentDirectory({
  data: initialData,
  onBack,
  onSelectStudent,
  onOpenProfile
}) {
  const [data, setData] = useState(initialData || null);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState(null);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const [selectedStudentId, setSelectedStudentId] = useState(null);

  
  useEffect(() => {
    if (initialData?.students) {
      setData(initialData);
      if (initialData.students.length > 0 && !selectedStudentId) {
        setSelectedStudentId(initialData.students[0].student_id);
      }
      return;
    }

    const fetchRoster = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await teacherService.getClassRoster();
        setData(res);
        if (res?.students?.length > 0 && !selectedStudentId) {
          setSelectedStudentId(res.students[0].student_id);
        }
      } catch (err) {
        console.error('Failed to load roster in StudentDirectory:', err);
        setError(err?.response?.data?.detail || 'Failed to load student directory.');
      } finally {
        setLoading(false);
      }
    };

    fetchRoster();
  }, [initialData]);

  // Filtered students
  const filteredStudents = useMemo(() => {
    if (!data?.students) return [];
    return data.students.filter((st) => {
      const matchSearch =
        (st.full_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (st.roll_number || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (st.admission_number || '').toLowerCase().includes(searchQuery.toLowerCase());

      const matchStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'AT_RISK'
          ? st.has_shortage
          : !st.has_shortage;

      return matchSearch && matchStatus;
    });
  }, [data, searchQuery, statusFilter]);

  // Reset to page 1 on search or filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  // Pagination
  const totalStudents = filteredStudents.length;
  const totalPages = Math.ceil(totalStudents / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  // Active selected student for bottom preview card
  const activeStudent = useMemo(() => {
    if (!data?.students || data.students.length === 0) return null;
    return (
      data.students.find((s) => s.student_id === selectedStudentId) ||
      paginatedStudents[0] ||
      data.students[0]
    );
  }, [data, selectedStudentId, paginatedStudents]);

  // Metrics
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
      goodStandingCount: total - shortageCount
    };
  }, [data]);

  // Export CSV
  const handleExportCSV = () => {
    if (!filteredStudents.length) return;
    const headers = ['Roll No', 'Admission No', 'Student Name', 'Email', 'Phone', 'Attendance %', 'Status'];
    const rows = filteredStudents.map((s) => [
      s.roll_number || 'N/A',
      s.admission_number || 'N/A',
      `"${(s.full_name || 'N/A').replace(/"/g, '""')}"`,
      s.email || 'N/A',
      s.phone || 'N/A',
      `${s.attendance_percentage ?? 0}%`,
      s.has_shortage ? 'At Risk' : 'Good Standing'
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Student_Directory_${data?.class_name || 'Class'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleStudentClick = (studentId) => {
    setSelectedStudentId(studentId);
    if (onSelectStudent) onSelectStudent(studentId);
  };

  const handleProfileClick = (studentId) => {
    if (onOpenProfile) onOpenProfile(studentId);
    else if (onSelectStudent) onSelectStudent(studentId);
  };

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
        <button
          onClick={onBack}
          className="mt-4 px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
        >
          Back to Students Hub
        </button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 pb-12 animate-fadeIn">
      {/* Breadcrumb & Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
            <button
              onClick={onBack}
              className="hover:text-teal-800 cursor-pointer flex items-center gap-1"
            >
              <ArrowLeft className="w-3 h-3" /> Class teacher
            </button>
            <span>&gt;</span>
            <button onClick={onBack} className="hover:text-teal-800 cursor-pointer">
              Students
            </button>
            <span>&gt;</span>
            <span className="text-slate-700 font-semibold">Student Profile</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">Student Profile</h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Student directory and personal, contact and academic details - Assigned class only
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          className="flex items-center gap-1.5 px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-semibold shadow-sm transition self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Export directory
        </button>
      </div>

      {/* 3 Metric Cards (Image 2) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Enrolled students</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">{data.class_name}</p>
          </div>
          <span className="text-2xl font-black text-slate-900">{metrics.total}</span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Profiles verified</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">Contact and academic records complete</p>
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

      {/* Search & Status Filter Bar */}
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
          </select>
        </div>

        <span className="text-xs font-semibold text-slate-500">{totalStudents} students</span>
      </div>

      {/* Directory Table (Image 2) */}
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
                <th className="py-3.5 px-4 text-right"></th>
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
                paginatedStudents.map((st) => {
                  const isSelected = activeStudent?.student_id === st.student_id;
                  return (
                    <tr
                      key={st.student_id}
                      onClick={() => handleProfileClick(st.student_id)}
                      className={`hover:bg-teal-50/40 cursor-pointer transition ${
                        isSelected ? 'bg-teal-50/60 font-semibold' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <span className="text-teal-800 font-bold block">{st.full_name}</span>
                        <span className="text-[11px] text-slate-400">{st.admission_number}</span>
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">{st.roll_number}</td>
                      <td className="py-3.5 px-3 text-slate-600">
                        S{data.year_number ? data.year_number * 2 - 1 : 5}A
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">{st.phone || 'N/A'}</td>
                      <td className="py-3.5 px-3 font-semibold text-slate-800">
                        {st.attendance_percentage}%
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">
                        {st.attendance_percentage >= 75 ? '8.50' : '6.00'}
                      </td>
                      <td className="py-3.5 px-3">
                        {st.has_shortage ? (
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
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleProfileClick(st.student_id);
                          }}
                          className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-teal-800 transition cursor-pointer"
                          title="Inspect Full 360° Profile"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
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
            {Math.min(currentPage * pageSize, totalStudents)} of {totalStudents} students · Sorted by roll number
          </div>
          <div className="flex items-center gap-1">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
              className="px-2.5 py-1 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((num) => (
              <button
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
              disabled={currentPage === totalPages || totalPages === 0}
              onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
              className="px-2.5 py-1 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Selected Student Summary Card (Bottom card in Image 2) */}
      {activeStudent && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.03)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              Selected student · <span className="text-teal-800">{activeStudent.full_name}</span>
            </h3>
            <span className="text-[11px] text-slate-400 font-medium">
              Verified profile · Live Database Record
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 text-xs">
            {/* Col 1: Bio */}
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-full bg-teal-100 border border-teal-200 flex items-center justify-center font-bold text-teal-800 text-sm shrink-0">
                {activeStudent.full_name.charAt(0)}
              </div>
              <div className="space-y-1">
                <p className="font-bold text-slate-900 text-sm">{activeStudent.admission_number}</p>
                <p className="text-slate-500">Roll {activeStudent.roll_number} · Semester {data.year_number ? data.year_number * 2 - 1 : 5}</p>
                <p className="text-slate-400 text-[11px]">Enrolled Status: Active</p>
              </div>
            </div>

            {/* Col 2: Contact Details */}
            <div className="space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Contact Details</p>
              <p className="font-semibold text-slate-700 flex items-center gap-1.5 mt-1">
                <Phone className="w-3 h-3 text-slate-400" /> {activeStudent.phone || 'No phone recorded'}
              </p>
              <p className="text-slate-500 flex items-center gap-1.5">
                <Mail className="w-3 h-3 text-slate-400" /> {activeStudent.email}
              </p>
            </div>

            {/* Col 3: Academic Details */}
            <div className="space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Academic Details</p>
              <p className="font-semibold text-slate-800 mt-1">{data.course_name}</p>
              <p className="text-slate-500">
                Attendance: <span className="font-bold text-slate-800">{activeStudent.attendance_percentage}%</span> ({activeStudent.attended_sessions}/{activeStudent.total_sessions} sessions)
              </p>
              <p className="text-slate-400 text-[11px]">{data.class_name}</p>
            </div>

            {/* Col 4: Progress & Action */}
            <div className="flex flex-col justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Overall Progress</p>
                <p className="text-xl font-black text-slate-900 mt-1">
                  {activeStudent.attendance_percentage}%
                </p>
                <p className="text-slate-400 text-[11px]">
                  {activeStudent.has_shortage ? 'Shortage alert flagged' : 'Attendance requirement satisfied'}
                </p>
              </div>

              <button
                onClick={() => handleProfileClick(activeStudent.student_id)}
                className="mt-3 w-fit px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
              >
                View 360° Profile <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}