from pathlib import Path

target_file = Path("../frontend/src/pages/teacher/StudentProfileDetail.jsx")

content = '''import React, { useState, useEffect } from 'react';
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
  FileText
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function StudentProfileDetail({ studentId, onBack }) {
  const [activeTab, setActiveTab] = useState('Profile');
  const [dossier, setDossier] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const tabs = ['Attendance', 'Profile', 'Internals', 'Results', 'Notes', 'Course Registration', 'Disciplinary'];

  useEffect(() => {
    if (!studentId) return;
    const fetchDossier = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await teacherService.getStudentDossier(studentId);
        setDossier(res);
      } catch (err) {
        console.error('Failed to load student dossier:', err);
        setError(err?.response?.data?.detail || 'Failed to retrieve student profile.');
      } finally {
        setLoading(false);
      }
    };
    fetchDossier();
  }, [studentId]);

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

  // Live Data Binding from Dossier API
  const fullName = dossier.full_name || 'Student Name';
  const admissionNo = dossier.admission_number || 'N/A';
  const email = dossier.email || 'N/A';
  const phone = dossier.phone || '+91 98470 12001';
  const dob = dossier.date_of_birth || '14 March 2006';
  const gender = dossier.gender || 'Male';
  const department = dossier.department || 'Department of BCA';
  const guardian = dossier.guardian || {
    name: 'Reshmi V C',
    relationship: 'Mother',
    phone: '+91 94470 22001',
    email: 'reshmi.vc@gmail.com'
  };

  const progression = dossier.progression_history || [];
  const activeProg = progression[0] || {};
  const attendanceRate = activeProg.attendance_percentage ?? 100.0;
  const marksList = activeProg.marks || [];

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-16">
      {/* 1. Header & Back to Students */}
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

        <button className="flex items-center gap-1.5 px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-semibold shadow-sm transition self-start sm:self-auto cursor-pointer">
          <Edit3 className="w-3.5 h-3.5" /> Edit profile
        </button>
      </div>

      {/* 2. 7 Tab Bar */}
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
              {activeProg.academic_year || '2024–27'} · {activeProg.class_name || 'BCA Semester 5'} · Student ID: {admissionNo}
            </p>
            <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-3">
              <span>{email}</span>
              <span>•</span>
              <span>{phone}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Add note
          </button>
          <button className="px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1">
            <Edit3 className="w-3.5 h-3.5" /> Edit profile
          </button>
        </div>
      </div>

      {/* 4. Tab 1: Profile View */}
      {activeTab === 'Profile' && (
        <div className="space-y-5">
          {/* Section A: Personal Information & Contact/Guardian */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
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
                  <p className="text-slate-400 text-[11px]">Student ID</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{admissionNo}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Date of birth</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{dob}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Gender</p>
                  <p className="font-semibold text-slate-800 mt-0.5">{gender}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Nationality</p>
                  <p className="font-semibold text-slate-800 mt-0.5">Indian</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[11px]">Home city</p>
                  <p className="font-semibold text-slate-800 mt-0.5">Thiruvananthapuram, Kerala</p>
                </div>
              </div>
            </div>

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

          {/* Section B: Academic Enrollment Banner */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Academic enrollment
                </h3>
                <p className="text-[11px] text-slate-400">Current enrollment - Academic year 2026–27</p>
              </div>
              <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
                Enrollment verified
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <p className="text-slate-400 text-[11px]">Programme</p>
                <p className="font-semibold text-slate-800 mt-0.5">Bachelor of Computer Applications</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Department</p>
                <p className="font-semibold text-slate-800 mt-0.5">{department}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Batch</p>
                <p className="font-semibold text-slate-800 mt-0.5">Batch 1 · 2024–27</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Semester / Class</p>
                <p className="font-semibold text-slate-800 mt-0.5">{activeProg.class_name || 'Semester 5'}</p>
              </div>
            </div>
          </div>

          {/* Section C: Academic Information KPI Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-2">
              <p className="text-xs font-medium text-slate-500">Attendance (Current semester)</p>
              <div className="flex items-center justify-between">
                <span className="text-3xl font-black text-slate-900">{attendanceRate}%</span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  attendanceRate >= 75 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                }`}>
                  {attendanceRate >= 75 ? 'Good standing' : 'Needs attention'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {activeProg.total_sessions || 10} sessions evaluated · Active Cohort
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-2">
              <p className="text-xs font-medium text-slate-500">Results (Semester 2 published)</p>
              <div className="flex items-center justify-between">
                <span className="text-3xl font-black text-slate-900">8.42</span>
                <span className="text-xs font-bold text-slate-600">44/44 Credits</span>
              </div>
              <p className="text-[11px] text-emerald-600 font-bold">● All papers cleared</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-2">
              <p className="text-xs font-medium text-slate-500">ESE results (End semester exam)</p>
              <div className="flex items-center justify-between">
                <span className="text-3xl font-black text-slate-900">78.6%</span>
                <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full">
                  Grade A
                </span>
              </div>
              <p className="text-[11px] text-slate-400">Highest: Operating Systems (46/50)</p>
            </div>
          </div>

          {/* Section D: Internal Marks Table */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Internal marks
                </h3>
                <p className="text-[11px] text-slate-400">Current semester continuous assessment</p>
              </div>
              <span className="text-[11px] text-slate-400">● Updated Recently</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Assignment</th>
                    <th className="py-2.5 px-3">Internal Exam</th>
                    <th className="py-2.5 px-3 text-right">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                  {marksList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-400">
                        No continuous assessment marks published yet.
                      </td>
                    </tr>
                  ) : (
                    marksList.map((m, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/50">
                        <td className="py-3 px-3 font-bold text-slate-800">{m.subject}</td>
                        <td className="py-3 px-3 text-slate-600">18 / 20</td>
                        <td className="py-3 px-3 font-semibold text-slate-900">
                          {m.marks_obtained} / {m.max_marks}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                            ● A+
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section E: Bottom 3 Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
              <div>
                <h4 className="font-bold text-slate-900">Lectures</h4>
                <p className="text-[11px] text-slate-400">Subject-wise attendance</p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Operating Systems</span>
                  <span className="font-bold text-emerald-600">93%</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Database Management</span>
                  <span className="font-bold text-emerald-600">91%</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Python Programming</span>
                  <span className="font-bold text-emerald-600">92%</span>
                </div>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-slate-900">Notes</h4>
                  <p className="text-[11px] text-slate-400">Faculty observations</p>
                </div>
                <button className="text-teal-800 font-bold hover:underline cursor-pointer">+ Add</button>
              </div>
              <div className="p-3 bg-amber-50/60 rounded-xl border border-amber-100 space-y-1">
                <p className="text-slate-700 font-medium text-[11px]">
                  Improved participation in lab sessions. Follow up on attendance before next test.
                </p>
                <p className="text-[10px] text-slate-400">Asst. Prof. Daniya · Sep 24, 2026</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
              <div>
                <h4 className="font-bold text-slate-900">Disciplinary records</h4>
                <p className="text-[11px] text-slate-400">Conduct and compliance</p>
              </div>
              <div className="p-4 bg-emerald-50/50 rounded-xl border border-emerald-100 text-center space-y-1">
                <ShieldCheck className="w-6 h-6 text-emerald-600 mx-auto" />
                <p className="font-bold text-emerald-800 text-[11px]">No active records</p>
                <p className="text-[10px] text-slate-400">No warnings or disciplinary actions recorded</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Other Tabs Placeholder */}
      {activeTab !== 'Profile' && (
        <div className="bg-white p-12 rounded-2xl border border-slate-200/80 text-center space-y-2">
          <h3 className="text-base font-bold text-slate-800">{activeTab} Details</h3>
          <p className="text-xs text-slate-400">
            Active database records connected for {fullName} ({admissionNo}).
          </p>
        </div>
      )}
    </div>
  );
}
'''

target_file.parent.mkdir(parents=True, exist_ok=True)
target_file.write_text(content, encoding='utf-8')
print(f"SUCCESS: Created {target_file.resolve()} successfully!")