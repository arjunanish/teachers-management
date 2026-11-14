import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Mail,
  Phone,
  ShieldCheck,
  Award,
  BookOpen,
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Plus,
  Edit3,
  User,
  MapPin,
  FileText,
  UserMinus,
  Save,
  X
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';

export default function StudentProfileDetail({ studentId, onBack }) {
  const [activeTab, setActiveTab] = useState('Profile');
  const [dossier, setDossier] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Edit Profile Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editFormData, setEditFormData] = useState({
    phone: '',
    email: '',
    date_of_birth: '',
    gender: 'Male',
    apaar_id: '',
    emergency_contact: '',
    guardian_name: '',
    guardian_phone: '',
    guardian_relationship: '',
    guardian_email: ''
  });
  const [isSaving, setIsSaving] = useState(false);

  // Drop Student State
  const [isDropConfirmOpen, setIsDropConfirmOpen] = useState(false);
  const [isDropping, setIsDropping] = useState(false);

  const tabs = ['Attendance', 'Profile', 'Internals', 'Course Registration'];

  const fetchDossier = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await teacherService.getStudentDossier(studentId);
      setDossier(res);

      // Populate edit form initial values
      setEditFormData({
        phone: res.phone || '',
        email: res.email || '',
        date_of_birth: res.date_of_birth || '',
        gender: res.gender || 'Male',
        apaar_id: res.apaar_id || '',
        emergency_contact: res.emergency_contact || '',
        guardian_name: res.guardian?.name || '',
        guardian_phone: res.guardian?.phone || '',
        guardian_relationship: res.guardian?.relationship || 'Parent',
        guardian_email: res.guardian?.email || ''
      });
    } catch (err) {
      console.error('Failed to load student dossier:', err);
      setError(err?.response?.data?.detail || 'Failed to retrieve student profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (studentId) {
      fetchDossier();
    }
  }, [studentId]);

  // Handle Save Profile
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await teacherService.updateStudentProfile(studentId, {
        phone: editFormData.phone,
        email: editFormData.email,
        date_of_birth: editFormData.date_of_birth || null,
        gender: editFormData.gender,
        apaar_id: editFormData.apaar_id.trim() || null,
        emergency_contact: editFormData.emergency_contact,
        guardian: {
          name: editFormData.guardian_name,
          phone: editFormData.guardian_phone,
          relationship: editFormData.guardian_relationship,
          email: editFormData.guardian_email
        }
      });
      setIsEditModalOpen(false);
      await fetchDossier();
    } catch (err) {
      alert(err?.response?.data?.detail || err?.response?.data?.errors?.apaar_id?.[0] || 'Failed to update student profile.');
    } finally {
      setIsSaving(false);
    }
  };

  // Handle Drop Student
  const handleDropStudent = async () => {
    try {
      setIsDropping(true);
      const activeEnr = dossier?.progression_history?.[0];
      await teacherService.withdrawStudentFromClass({
        student_id: studentId,
        enrollment_id: activeEnr?.enrollment_id,
        reason: 'Dropped from active roster by Class Teacher'
      });
      setIsDropConfirmOpen(false);
      alert('Student has been withdrawn from this class roster.');
      onBack();
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to withdraw student.');
    } finally {
      setIsDropping(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[460px] space-y-3">
        <RefreshCw className="w-8 h-8 text-teal-700 animate-spin" />
        <p className="text-xs font-semibold text-slate-600">Loading student 360° profile...</p>
      </div>
    );
  }

  if (error || !dossier) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-6 bg-white rounded-2xl border border-slate-200 text-center shadow-sm">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-800">{error || 'Student Record Not Found'}</h3>
        <button
          onClick={onBack}
          className="mt-4 px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
        >
          Back to Students
        </button>
      </div>
    );
  }

  const fullName = dossier.full_name || 'Student Name';
  const admissionNo = dossier.admission_number || '—';
  const email = dossier.email || '—';
  const phone = dossier.phone || '—';
  const dob = dossier.date_of_birth || '—';
  const gender = dossier.gender || '—';
  const department = dossier.department || '—';
  const guardian = dossier.guardian || {
    name: '—',
    relationship: '—',
    phone: '—',
    email: '—'
  };

  const progression = dossier.progression_history || [];
  const activeProg = progression[0] || {};
  const attendanceRate = activeProg.attendance_percentage ?? 100.0;
  const marksList = activeProg.marks || [];

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-16">
      {/* 1. Header & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-teal-800 transition cursor-pointer mb-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Profile</h1>
          <p className="text-xs text-slate-500 font-medium">
            Personal details, guardian contacts and academic enrollment.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={() => setIsEditModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" /> Edit profile
          </button>
          <button
            onClick={() => setIsDropConfirmOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-semibold transition cursor-pointer"
          >
            <UserMinus className="w-3.5 h-3.5" /> Drop from Class
          </button>
        </div>
      </div>

      {/* 2. 7 Tab Navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200">
        {tabs.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
              activeTab === tab
                ? 'bg-teal-800 text-white shadow-2xs'
                : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* 3. Student Avatar Banner Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_10px_rgba(0,0,0,0.02)] flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-teal-100 border border-teal-200 flex items-center justify-center font-black text-2xl text-teal-800 shrink-0">
            {fullName.charAt(0)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">{fullName}</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Active
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeProg.academic_year || '—'} · {activeProg.class_name || 'Active Class'} · Student ID: {admissionNo}
            </p>
            <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-3">
              <span>{email}</span>
              <span>•</span>
              <span>{phone}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            onClick={() => setIsEditModalOpen(true)}
            className="px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1"
          >
            <Edit3 className="w-3.5 h-3.5" /> Edit profile
          </button>
        </div>
      </div>

      {/* 4. Tab 1: Profile View */}
      {activeTab === 'Profile' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Personal Information */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Personal information
                </h3>
                <p className="text-[11px] text-slate-400">Student identity and demographic details</p>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-slate-400 text-[11px]">Full name</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{fullName}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Student ID / Admission</p>
                  <p className="font-semibold text-slate-800 mt-0.5 font-mono">{admissionNo}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Date of birth</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{dob}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Age</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{dossier.age ? `${dossier.age} yrs` : '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Gender</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{gender}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">APAAR / ABC ID</p>
                  <p className="font-semibold text-slate-800 mt-0.5 font-mono text-teal-800">{dossier.apaar_id || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Emergency Contact</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{dossier.emergency_contact || phone || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Home city</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{dossier.home_city || dossier.city || dossier.address || '—'}</p>
                </div>
              </div>
            </div>

            {/* Contact & Guardian */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Contact & guardian
                </h3>
                <p className="text-[11px] text-slate-400">Primary communication and emergency contact</p>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-slate-400 text-[11px]">Student email</p>
                  <p className="font-semibold text-slate-800 mt-0.5 truncate">{email}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Mobile</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{phone}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Guardian name</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{guardian.name}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Relationship</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{guardian.relationship}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Guardian mobile</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{guardian.phone}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Guardian email</p>
                  <p className="font-semibold text-slate-800 mt-0.5 truncate">{guardian.email}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Academic Enrollment Banner */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Academic enrollment
                </h3>
                <p className="text-[11px] text-slate-400">Current enrollment · Academic year {activeProg.academic_year || dossier.admission_batch || '—'}</p>
              </div>
              <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
                Enrollment verified
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <p className="text-slate-400 text-[11px]">Programme</p>
                <p className="font-semibold text-slate-800 mt-0.5">{dossier.programme || dossier.course || activeProg.course_name || '—'}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Department</p>
                <p className="font-semibold text-slate-800 mt-0.5">{department}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Batch</p>
                <p className="font-semibold text-slate-800 mt-0.5">{activeProg.academic_year || dossier.admission_batch || '—'}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Semester / Class</p>
                <p className="font-semibold text-slate-800 mt-0.5">{activeProg.class_name || (activeProg.semester ? `Semester ${activeProg.semester}` : '—')}</p>
              </div>
            </div>
          </div>

          {/* Internal Marks Table */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Internal marks
                </h3>
                <p className="text-[11px] text-slate-400">Current semester continuous assessment</p>
              </div>
              <span className="text-[11px] text-slate-400">● Live Marks Registry</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Assessment Title</th>
                    <th className="py-2.5 px-3">Marks Obtained</th>
                    <th className="py-2.5 px-3">Percentage</th>
                    <th className="py-2.5 px-3 text-right">Grade / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                  {marksList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        No continuous assessment marks published yet.
                      </td>
                    </tr>
                  ) : (
                    marksList.map((m, idx) => {
                      const pct = m.percentage != null ? m.percentage : (m.max_marks > 0 ? Math.round((m.marks_obtained / m.max_marks) * 100) : null);
                      return (
                        <tr key={idx} className="hover:bg-slate-50/50">
                          <td className="py-3 px-3">
                            <span className="font-bold text-slate-800 block">{m.subject}</span>
                            {m.subject_code && (
                              <span className="text-[10px] text-slate-400 font-mono">{m.subject_code}</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            <span className="font-medium text-slate-800 block">{m.title || 'Continuous Assessment'}</span>
                            {m.assessment_type_display && (
                              <span className="text-[10px] text-slate-400">{m.assessment_type_display}</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-900">
                            {m.is_absent ? (
                              <span className="text-rose-600 font-bold">Absent</span>
                            ) : (
                              <span>{m.marks_obtained} <span className="text-slate-400 font-normal">/ {m.max_marks}</span></span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-700">
                            {m.is_absent ? '—' : (pct != null ? `${pct}%` : '—')}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              m.is_absent
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : (m.grade === 'F' || (pct != null && pct < 50))
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-teal-50 text-teal-800 border-teal-200'
                            }`}>
                              ● {m.grade || (m.is_absent ? 'Absent' : (pct != null && pct >= 50 ? 'Passed' : 'Pending'))}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: EDIT PROFILE MODAL                                     */}
      {/* ============================================================== */}
      
        {/* ============================================================== */}
        {/* TAB 2: ATTENDANCE VIEW                                          */}
        {/* ============================================================== */}
        {activeTab === 'Attendance' && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Subject-wise attendance breakdown and lecture hours</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 font-medium">
                      Total Sessions: <strong className="text-slate-800">{prog.total_sessions}</strong>
                    </span>
                    {prog.late_sessions > 0 && (
                      <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 font-medium">
                        Late: <strong className="font-bold">{prog.late_sessions}</strong>
                      </span>
                    )}
                    <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                      prog.attendance_percentage >= 75
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}>
                      {prog.attendance_percentage}% Overall Attendance
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Subject</th>
                        <th className="py-2.5 px-3">Subject Code</th>
                        <th className="py-2.5 px-3">Attended / Total</th>
                        <th className="py-2.5 px-3">Percentage</th>
                        <th className="py-2.5 px-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                      {(!prog.subject_attendance || prog.subject_attendance.length === 0) ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            No subject-wise attendance recorded for this semester yet.
                          </td>
                        </tr>
                      ) : (
                        prog.subject_attendance.map((sub, sIdx) => (
                          <tr key={sIdx} className="hover:bg-slate-50/50">
                            <td className="py-3 px-3 font-bold text-slate-800">{sub.subject}</td>
                            <td className="py-3 px-3 text-slate-500">{sub.code || '—'}</td>
                            <td className="py-3 px-3 text-slate-700 font-semibold">
                              {sub.attended_sessions} / {sub.total_sessions}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2">
                                <div className="w-24 bg-slate-100 h-2 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${sub.shortage ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                    style={{ width: `${Math.min(sub.percentage, 100)}%` }}
                                  />
                                </div>
                                <span className={`font-bold ${sub.shortage ? 'text-amber-600' : 'text-slate-700'}`}>
                                  {sub.percentage}%
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              {sub.shortage ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                  <AlertTriangle className="w-3 h-3" /> Shortage
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" /> Eligible
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {prog.recent_logs && prog.recent_logs.length > 0 && (
                  <div className="pt-3 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">Recent Attendance Logs</span>
                      <span className="text-[10px] text-slate-400">Chronological history with arrival timestamps</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {prog.recent_logs.slice(0, 9).map((log, lIdx) => (
                        <div key={lIdx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs flex items-center justify-between">
                          <div className="truncate pr-2">
                            <div className="font-bold text-slate-800 text-[11px] truncate max-w-[130px]">{log.subject}</div>
                            <div className="text-[10px] text-slate-400 font-mono">{log.date}</div>
                          </div>
                          <div className="shrink-0">
                            {log.status === 'PRESENT' && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Present
                              </span>
                            )}
                            {log.status === 'LATE' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap" title={log.late_time ? `Present - Arrived late at ${log.late_time}` : 'Present (Late)'}>
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                <span>Present</span>
                                <span className="text-amber-700 font-semibold">(Late · {log.late_time || 'Late'})</span>
                              </span>
                            )}
                            {log.status === 'ABSENT' && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                Absent
                              </span>
                            )}
                            {log.status === 'EXCUSED' && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                Excused
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 3: INTERNAL MARKS & EXAM RESULTS VIEW                       */}
        {/* ============================================================== */}
        {(activeTab === 'Internals' || activeTab === 'Results' || activeTab === 'Marks') && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Continuous assessment and semester internal marks</p>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    Total Assessments: {prog.marks?.length || 0}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Subject</th>
                        <th className="py-2.5 px-3">Assessment Title</th>
                        <th className="py-2.5 px-3">Marks Obtained</th>
                        <th className="py-2.5 px-3">Percentage</th>
                        <th className="py-2.5 px-3 text-right">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                      {(!prog.marks || prog.marks.length === 0) ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            No internal assessment marks recorded for this semester yet.
                          </td>
                        </tr>
                      ) : (
                        prog.marks.map((m, mIdx) => {
                          const pct = m.max_marks > 0 ? Math.round((m.marks_obtained / m.max_marks) * 100) : 0;
                          return (
                            <tr key={mIdx} className="hover:bg-slate-50/50">
                              <td className="py-3 px-3 font-bold text-slate-800">{m.subject}</td>
                              <td className="py-3 px-3 text-slate-600">{m.title}</td>
                              <td className="py-3 px-3 font-bold text-slate-900">
                                {m.marks_obtained} <span className="text-slate-400 font-normal">/ {m.max_marks}</span>
                              </td>
                              <td className="py-3 px-3 font-semibold text-slate-700">{pct}%</td>
                              <td className="py-3 px-3 text-right">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  pct >= 50
                                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}>
                                  {m.remarks || (pct >= 50 ? 'Cleared' : 'Failed')}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 4: COURSE REGISTRATION VIEW                                 */}
        {/* ============================================================== */}
        {activeTab === 'Course Registration' && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Enrolled courses from College Basket, Minor papers, and MDC</p>
                  </div>
                  <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-md border border-indigo-200">
                    {prog.courses?.length || 0} Registered Courses
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(!prog.courses || prog.courses.length === 0) ? (
                    <div className="col-span-2 py-8 text-center text-slate-400 text-xs">
                      No course registrations recorded for this semester yet.
                    </div>
                  ) : (
                    prog.courses.map((course, cIdx) => (
                      <div key={cIdx} className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                              {course.category}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">{course.subject_code}</span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-800">{course.subject_name}</h4>
                          {course.registered_at && (
                            <p className="text-[10px] text-slate-400">Registered on: {course.registered_at}</p>
                          )}
                        </div>
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {course.status || 'ENROLLED'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {isEditModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-scaleUp">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Edit Student Profile</h3>
                <p className="text-xs text-slate-500">{fullName} ({admissionNo})</p>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="p-1.5 hover:bg-slate-200 rounded-full text-slate-400 hover:text-slate-700 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Student Contact & Info
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Student Phone</label>
                    <input
                      type="text"
                      value={editFormData.phone}
                      onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Student Email</label>
                    <input
                      type="email"
                      value={editFormData.email}
                      onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Date of Birth</label>
                    <input
                      type="date"
                      value={editFormData.date_of_birth}
                      onChange={(e) => setEditFormData({ ...editFormData, date_of_birth: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Gender</label>
                    <select
                      value={editFormData.gender}
                      onChange={(e) => setEditFormData({ ...editFormData, gender: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">APAAR / ABC ID</label>
                    <input
                      type="text"
                      maxLength={20}
                      placeholder="12-digit APAAR ID"
                      value={editFormData.apaar_id}
                      onChange={(e) => setEditFormData({ ...editFormData, apaar_id: e.target.value.replace(/\s+/g, '') })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Emergency Contact</label>
                    <input
                      type="text"
                      value={editFormData.emergency_contact}
                      onChange={(e) => setEditFormData({ ...editFormData, emergency_contact: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Guardian Information
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Guardian Name</label>
                    <input
                      type="text"
                      value={editFormData.guardian_name}
                      onChange={(e) => setEditFormData({ ...editFormData, guardian_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Relationship</label>
                    <input
                      type="text"
                      value={editFormData.guardian_relationship}
                      onChange={(e) => setEditFormData({ ...editFormData, guardian_relationship: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Guardian Phone</label>
                    <input
                      type="text"
                      value={editFormData.guardian_phone}
                      onChange={(e) => setEditFormData({ ...editFormData, guardian_phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Guardian Email</label>
                    <input
                      type="email"
                      value={editFormData.guardian_email}
                      onChange={(e) => setEditFormData({ ...editFormData, guardian_email: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 bg-slate-50 -mx-6 -mb-6 mt-4 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-teal-800 hover:bg-teal-900 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 2: DROP STUDENT CONFIRMATION DIALOG                      */}
      {/* ============================================================== */}
      {isDropConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4 animate-scaleUp text-center">
            <div className="w-12 h-12 rounded-full bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
              <UserMinus className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Withdraw Student from Class?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to drop <span className="font-bold text-slate-800">{fullName}</span> from the active roster of this class?
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Their attendance and grade records will remain safe, but they will be removed from your active roster.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                onClick={() => setIsDropConfirmOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isDropping}
                onClick={handleDropStudent}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1 cursor-pointer"
              >
                {isDropping ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                Yes, Drop Student
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}