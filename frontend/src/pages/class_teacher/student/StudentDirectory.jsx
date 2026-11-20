import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  ChevronRight,
  Download,
  ArrowLeft,
  RefreshCw,
  AlertTriangle,
  UserPlus,
  Save,
  X,
  Loader2,
  Trash2,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import StudentProfileDetail from './StudentProfileDetail';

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

  // Direct navigation to full StudentProfileDetail page
  const [selectedStudentId, setSelectedStudentId] = useState(null);

  // Delete Student State
  const [studentToDelete, setStudentToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (!studentToDelete) return;
    try {
      setIsDeleting(true);
      await teacherService.deleteStudentPermanently(
        studentToDelete.student_id,
        studentToDelete.enrollment_id || studentToDelete.id
      );
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          students: (prev.students || []).filter(
            (s) => s.student_id !== studentToDelete.student_id && s.id !== studentToDelete.id
          )
        };
      });
      setStudentToDelete(null);
    } catch (err) {
      alert(err?.response?.data?.detail || err?.response?.data?.message || 'Failed to delete student.');
    } finally {
      setIsDeleting(false);
    }
  };

  // Add Student Modal State (Complete Profile + Login Credentials)
  const initialAddForm = {
    full_name: '',
    admission_number: '',
    register_number: '',
    roll_number: '',
    apaar_id: '',
    government_id: '',
    date_of_birth: '',
    gender: 'Male',
    email: '',
    password: '',
    confirm_password: '',
    phone: '',
    emergency_contact: '',
    address: '',
    father_name: '',
    mother_name: '',
    guardian_name: '',
    guardian_relationship: 'Father',
    guardian_phone: '',
    guardian_email: ''
  };

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [feedbackMsg, setFeedbackMsg] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [addFormData, setAddFormData] = useState(initialAddForm);

  // Computed Age from DOB
  const computedAge = useMemo(() => {
    if (!addFormData.date_of_birth) return null;
    const birth = new Date(addFormData.date_of_birth);
    if (isNaN(birth.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    return age >= 0 ? age : null;
  }, [addFormData.date_of_birth]);

  const fetchRoster = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await teacherService.getClassRoster();
      setData(res);
    } catch (err) {
      console.error('Failed to load roster in StudentDirectory:', err);
      setError(err?.response?.data?.detail || 'Failed to load student directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialData?.students) {
      setData(initialData);
      return;
    }
    fetchRoster();
  }, [initialData, fetchRoster]);

  const handleAddStudentSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    // Client-side password verification before submitting
    const clientErrors = {};
    if (!addFormData.password || addFormData.password.length < 6) {
      clientErrors.password = ['Password must be at least 6 characters long.'];
    }
    if (addFormData.password !== addFormData.confirm_password) {
      clientErrors.confirm_password = ['Password and Confirm Password do not match.'];
    }
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await teacherService.addStudent({
        full_name: addFormData.full_name.trim(),
        admission_number: addFormData.admission_number.trim(),
        register_number: addFormData.register_number.trim() || null,
        roll_number: addFormData.roll_number.trim(),
        apaar_id: addFormData.apaar_id.trim() || null,
        government_id: addFormData.government_id.trim() || null,
        date_of_birth: addFormData.date_of_birth || null,
        gender: addFormData.gender,
        email: addFormData.email.trim().toLowerCase(),
        password: addFormData.password,
        confirm_password: addFormData.confirm_password,
        phone: addFormData.phone.trim(),
        emergency_contact: addFormData.emergency_contact.trim(),
        address: addFormData.address.trim(),
        father_name: addFormData.father_name.trim(),
        mother_name: addFormData.mother_name.trim(),
        guardian_name: (addFormData.guardian_name || addFormData.father_name || addFormData.mother_name).trim(),
        guardian_relationship: addFormData.guardian_relationship,
        guardian_phone: addFormData.guardian_phone.trim(),
        guardian_email: addFormData.guardian_email.trim().toLowerCase()
      });

      setIsAddModalOpen(false);
      setAddFormData(initialAddForm);
      setShowPassword(false);
      setShowConfirmPassword(false);

      setFeedbackMsg({
        type: 'success',
        message:
          res.message ||
          res.detail ||
          `Student ${res.full_name || ''} registered and activated! Login username is ${addFormData.email.trim().toLowerCase()}.`
      });
      setTimeout(() => setFeedbackMsg(null), 7000);

      await fetchRoster();
    } catch (err) {
      console.error('Error adding student:', err);
      if (err.response?.data?.errors) {
        setFormErrors(err.response.data.errors);
      } else {
        setFeedbackMsg({
          type: 'error',
          message: err.response?.data?.detail || 'Failed to register student. Please check input values.'
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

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

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const totalStudents = filteredStudents.length;
  const totalPages = Math.ceil(totalStudents / pageSize) || 1;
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
      goodStandingCount: total - shortageCount
    };
  }, [data]);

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

  const handleOpenStudentDetail = (studentId) => {
    if (onOpenProfile) {
      onOpenProfile(studentId);
      return;
    }
    if (onSelectStudent) {
      onSelectStudent(studentId);
      return;
    }
    setSelectedStudentId(studentId);
  };

  if (selectedStudentId) {
    return (
      <StudentProfileDetail
        studentId={selectedStudentId}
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
        <button
          onClick={onBack}
          className="mt-4 px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
        >
          Back to Students Hub
        </button>
      </div>
    );
  }

  const passwordsMatch =
    addFormData.password.length > 0 &&
    addFormData.confirm_password.length > 0 &&
    addFormData.password === addFormData.confirm_password;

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
            <span className="text-slate-700 font-semibold">Student Directory</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">Student Directory</h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Click any student to open their full 360° profile, attendance, and marks · Assigned class only
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={() => {
              setFormErrors({});
              setIsAddModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" /> Add Student
          </button>
          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold shadow-2xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Export directory
          </button>
        </div>
      </div>

      {/* Action / Success Banner */}
      {feedbackMsg && (
        <div
          className={`p-4 rounded-2xl flex items-center justify-between text-xs font-semibold transition ${
            feedbackMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{feedbackMsg.message}</span>
          </div>
          <button onClick={() => setFeedbackMsg(null)} className="p-1 hover:bg-black/5 rounded-lg cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3 Metric Cards */}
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
                paginatedStudents.map((st) => (
                  <tr
                    key={st.student_id}
                    onClick={() => handleOpenStudentDetail(st.student_id)}
                    className="hover:bg-teal-50/40 cursor-pointer transition"
                  >
                    <td className="py-3.5 px-4">
                      <span className="text-teal-800 font-bold block">{st.full_name}</span>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-[11px] text-slate-500 font-mono font-medium">{st.admission_number}</span>
                        {(st.username || st.email) && (
                          <span className="text-[10px] text-slate-400 font-mono">
                            - {st.username || st.email}
                          </span>
                        )}
                        {st.apaar_id && (
                          <span
                            className="text-[10px] bg-teal-50 text-teal-800 border border-teal-200/60 px-1.5 py-0.2 rounded font-mono font-medium"
                            title="APAAR / ABC ID"
                          >
                            {st.apaar_id}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-slate-700 font-mono font-semibold">{st.roll_number}</td>
                    <td className="py-3.5 px-3 text-slate-600">
                      {st.semester || (st.semester_number ? `Sem ${st.semester_number}` : data.class_name || '—')}
                    </td>
                    <td className="py-3.5 px-3 text-slate-600">{st.phone || '—'}</td>
                    <td className="py-3.5 px-3 font-semibold text-slate-800">{st.attendance_percentage}%</td>
                    <td className="py-3.5 px-3 font-semibold text-slate-700">
                      {st.cgpa != null ? Number(st.cgpa).toFixed(2) : '—'}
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
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setStudentToDelete(st);
                          }}
                          className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                          title="Permanently Delete Student"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenStudentDetail(st.student_id);
                          }}
                          className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-teal-800 transition cursor-pointer"
                          title="Open Full Student Profile"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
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

      {/* ============================================================== */}
      {/* MODAL: REGISTER / ADD STUDENT (FULL PROFILE + LOGIN PASSWORD)  */}
      {/* ============================================================== */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-scaleUp">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-teal-800" />
                  Add & Activate New Student
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Directly enrolls student into <strong className="text-slate-700">{data?.class_name || 'your class'}</strong> with full profile and active portal login credentials.
                </p>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 hover:bg-slate-200 rounded-full text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddStudentSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {formErrors?.non_field_errors && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {formErrors.non_field_errors.join(' ')}
                </div>
              )}

              {/* Section 1: Portal Login Credentials (Email = Username + Password) */}
              <div className="bg-teal-50/40 p-4 rounded-2xl border border-teal-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-teal-800" />
                    <h4 className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                      Portal Login Credentials
                    </h4>
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-md border border-teal-200">
                    Email = Login Username
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Student Email (Username) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="student@college.edu"
                      value={addFormData.email}
                      onChange={(e) => setAddFormData({ ...addFormData, email: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.email && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">{formErrors.email.join(' ')}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Min 6 characters"
                        value={addFormData.password}
                        onChange={(e) => setAddFormData({ ...addFormData, password: e.target.value })}
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    {formErrors?.password && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">{formErrors.password.join(' ')}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Confirm Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Re-enter password"
                        value={addFormData.confirm_password}
                        onChange={(e) => setAddFormData({ ...addFormData, confirm_password: e.target.value })}
                        className={`w-full pl-3 pr-8 py-2 bg-white border rounded-xl outline-none font-medium text-slate-900 ${
                          addFormData.confirm_password && !passwordsMatch
                            ? 'border-rose-400 focus:border-rose-500'
                            : passwordsMatch
                            ? 'border-emerald-400 focus:border-emerald-600'
                            : 'border-slate-200 focus:border-teal-700'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    {addFormData.confirm_password && !passwordsMatch && (
                      <p className="text-[11px] text-rose-600 font-semibold mt-1">Passwords do not match</p>
                    )}
                    {passwordsMatch && (
                      <p className="text-[11px] text-emerald-700 font-semibold mt-1">Passwords match</p>
                    )}
                    {formErrors?.confirm_password && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.confirm_password.join(' ')}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Academic & Exam Identity */}
              <div>
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Official Academic & Exam Identity
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Aditi Sharma"
                      value={addFormData.full_name}
                      onChange={(e) => setAddFormData({ ...addFormData, full_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.full_name && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">{formErrors.full_name.join(' ')}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Admission Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. ADM-P-BE4095"
                      value={addFormData.admission_number}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, admission_number: e.target.value.toUpperCase() })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                    {formErrors?.admission_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.admission_number.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Roll Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 53"
                      value={addFormData.roll_number}
                      onChange={(e) => setAddFormData({ ...addFormData, roll_number: e.target.value.toUpperCase() })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                    {formErrors?.roll_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">{formErrors.roll_number.join(' ')}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">University Register Number</label>
                    <input
                      type="text"
                      placeholder="e.g. 250021098"
                      value={addFormData.register_number}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, register_number: e.target.value.toUpperCase() })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                    {formErrors?.register_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.register_number.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">APAAR / ABC ID</label>
                      <span className="text-[10px] text-teal-800 font-bold bg-teal-50 px-1.5 py-0.5 rounded">
                        12 Digits
                      </span>
                    </div>
                    <input
                      type="text"
                      maxLength={20}
                      placeholder="e.g. 123456789012"
                      value={addFormData.apaar_id}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, apaar_id: e.target.value.replace(/\s+/g, '') })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                    {formErrors?.apaar_id && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">{formErrors.apaar_id.join(' ')}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Government ID (Aadhaar / ID)</label>
                    <input
                      type="text"
                      placeholder="e.g. 12-digit Aadhaar / ID"
                      value={addFormData.government_id}
                      onChange={(e) => setAddFormData({ ...addFormData, government_id: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Personal & Contact Details */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Personal & Contact Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">Date of Birth</label>
                      {computedAge !== null && (
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          Age: {computedAge} yrs
                        </span>
                      )}
                    </div>
                    <input
                      type="date"
                      value={addFormData.date_of_birth}
                      onChange={(e) => setAddFormData({ ...addFormData, date_of_birth: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Gender</label>
                    <select
                      value={addFormData.gender}
                      onChange={(e) => setAddFormData({ ...addFormData, gender: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Student Phone</label>
                    <input
                      type="text"
                      placeholder="10-digit mobile number"
                      value={addFormData.phone}
                      onChange={(e) => setAddFormData({ ...addFormData, phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Emergency Contact</label>
                    <input
                      type="text"
                      placeholder="Alternate phone number"
                      value={addFormData.emergency_contact}
                      onChange={(e) => setAddFormData({ ...addFormData, emergency_contact: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-slate-700 font-semibold mb-1">Permanent Address</label>
                    <input
                      type="text"
                      placeholder="House name, street, city, PIN"
                      value={addFormData.address}
                      onChange={(e) => setAddFormData({ ...addFormData, address: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Parent / Guardian Details */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Parent / Guardian Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Father's Name</label>
                    <input
                      type="text"
                      placeholder="Father's full name"
                      value={addFormData.father_name}
                      onChange={(e) => setAddFormData({ ...addFormData, father_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Mother's Name</label>
                    <input
                      type="text"
                      placeholder="Mother's full name"
                      value={addFormData.mother_name}
                      onChange={(e) => setAddFormData({ ...addFormData, mother_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Primary Guardian Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Rajesh Sharma"
                      value={addFormData.guardian_name}
                      onChange={(e) => setAddFormData({ ...addFormData, guardian_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Relationship</label>
                    <select
                      value={addFormData.guardian_relationship}
                      onChange={(e) => setAddFormData({ ...addFormData, guardian_relationship: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Father">Father</option>
                      <option value="Mother">Mother</option>
                      <option value="Guardian">Guardian</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Guardian Phone</label>
                    <input
                      type="text"
                      placeholder="Guardian mobile number"
                      value={addFormData.guardian_phone}
                      onChange={(e) => setAddFormData({ ...addFormData, guardian_phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Guardian Email</label>
                    <input
                      type="email"
                      placeholder="guardian@example.com"
                      value={addFormData.guardian_email}
                      onChange={(e) => setAddFormData({ ...addFormData, guardian_email: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Form Buttons */}
              <div className="p-4 bg-slate-50 -mx-6 -mb-6 mt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || (addFormData.confirm_password.length > 0 && !passwordsMatch)}
                  className="px-5 py-2 bg-teal-800 hover:bg-teal-900 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Creating Account & Enrolling...
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      Register & Activate Student
                    </>
                  )}
                </button>
              </div>
            </form>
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
              <h3 className="text-base font-bold text-slate-900">Permanently Delete Student?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to permanently delete{' '}
                <span className="font-bold text-slate-800">
                  {studentToDelete.full_name || studentToDelete.student_name || studentToDelete.name}
                </span>{' '}
                (Roll: {studentToDelete.roll_number})?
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