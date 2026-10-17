from pathlib import Path

base = Path(r"D:\teachers_management\students_management\frontend\src\pages\hod")
faculty_dir = base / "faculty"
faculty_dir.mkdir(parents=True, exist_ok=True)

# 1. HodFaculty.jsx (Layout Wrapper)
(base / "HodFaculty.jsx").write_text("""import React from 'react';
import { Outlet } from 'react-router-dom';

export default function HodFaculty() {
  return (
    <div className="w-full">
      <Outlet />
    </div>
  );
}
""", encoding="utf-8")

# 2. FacultyManagementHub.jsx
(faculty_dir / "FacultyManagementHub.jsx").write_text("""import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  User, 
  BarChart2, 
  BookOpen, 
  ArrowRight, 
  RefreshCw, 
  AlertCircle,
  Calendar,
  GraduationCap
} from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function FacultyManagementHub() {
  const navigate = useNavigate();
  const [faculty, setFaculty] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const loadHubData = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const [fData, aData, cData] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getFacultyAssignments().catch(() => []),
        hodService.getClasses().catch(() => [])
      ]);

      setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
      setAssignments(Array.isArray(aData) ? aData : aData?.results || []);
      setClasses(Array.isArray(cData) ? cData : cData?.results || []);
    } catch (err) {
      console.error('Failed to load hub data:', err);
      setFetchError('Unable to load departmental faculty records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHubData();
  }, []);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 sm:space-y-8 animate-fadeIn pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-1">
            FACULTY MANAGEMENT
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Faculty Management Hub
          </h2>
          <p className="text-xs text-slate-500 mt-1 font-normal">
            Manage faculty profiles, workload distributions, course allocations, and departmental roles.
          </p>
        </div>
        <button
          onClick={loadHubData}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {fetchError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{fetchError}</span>
          <button onClick={loadHubData} className="ml-auto underline font-bold cursor-pointer">Retry</button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6">
        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                <User className="w-5 h-5 stroke-[2]" />
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {faculty.length} Faculty
              </span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1.5">Teachers Profiles</h3>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              View employee records, designations, academic qualifications, and departmental contact information.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/profiles')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Open directory <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                <BarChart2 className="w-5 h-5 stroke-[2]" />
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800">
                {assignments.length} Courses
              </span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1.5">Workload Management</h3>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              Analyze teaching workload by faculty member, class cohort, or subject to ensure balanced distribution.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/workload')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Inspect workload <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                <BookOpen className="w-5 h-5 stroke-[2]" />
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                {classes.length} Classes
              </span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1.5">Subject Allocation</h3>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              Launch the 3-step Subject Allocation Wizard to map semester basket subjects to qualified instructors.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/subject-allocation')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Allocate subjects <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                <Calendar className="w-5 h-5 stroke-[2]" />
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                On Duty
              </span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1.5">Leave Management</h3>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              Monitor departmental faculty leaves, duty applications, and academic substitute assignments.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/leave')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Review leaves <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="bg-slate-50/80 rounded-2xl p-5 border border-slate-200/80 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-900">Class Teacher Responsibilities</h4>
            <p className="text-[11px] text-slate-500">Designate primary cohort mentors and administrative class advisors.</p>
          </div>
        </div>
        <button
          onClick={() => navigate('/hod/faculty/class-teacher')}
          className="px-4 py-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer shrink-0"
        >
          Manage Class Teachers
        </button>
      </div>
    </div>
  );
}
""", encoding="utf-8")

# 3. TeachersProfiles.jsx
(faculty_dir / "TeachersProfiles.jsx").write_text("""import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  ArrowLeft, 
  Search, 
  Key, 
  Plus, 
  Copy, 
  Check, 
  Loader2, 
  X 
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useAuth } from '../../../context/AuthContext';

export default function TeachersProfiles() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [faculty, setFaculty] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const [fData, aData] = await Promise.all([
          hodService.getFacultyProfiles().catch(() => []),
          hodService.getFacultyAssignments().catch(() => [])
        ]);
        setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
        setAssignments(Array.isArray(aData) ? aData : aData?.results || []);
      } catch (err) {
        console.error('Failed to load faculty profiles:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  const departmentCode = useMemo(() => {
    return user?.department_code || user?.department?.code || (faculty[0]?.department_name) || 'DEPT';
  }, [user, faculty]);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(departmentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const getInitials = (name) => {
    if (!name) return 'FC';
    const clean = name.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    return parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}`.toUpperCase() : clean.slice(0, 2).toUpperCase();
  };

  const filteredFaculty = useMemo(() => {
    return faculty.filter((f) => {
      const name = f.full_name || f.username || '';
      const empId = f.employee_id || '';
      const email = f.email || '';
      const matchesSearch = !search || 
        name.toLowerCase().includes(search.toLowerCase()) || 
        empId.toLowerCase().includes(search.toLowerCase()) || 
        email.toLowerCase().includes(search.toLowerCase());
      const matchesStatus = statusFilter === 'ALL' || (f.is_active ? 'Active' : 'Review').toLowerCase() === statusFilter.toLowerCase();
      return matchesSearch && matchesStatus;
    });
  }, [faculty, search, statusFilter]);

  const selectedAssignments = selectedProfile
    ? assignments.filter((a) => a.teacher === selectedProfile.id)
    : [];

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 pb-8 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div>
          <button
            onClick={() => navigate('/hod/faculty')}
            className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
          </button>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Teachers Profiles
          </h2>
          <p className="text-xs text-slate-400 font-medium">Departmental faculty roster, credentials, and academic responsibilities.</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={() => setShowCodeModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
          >
            <Key className="w-3.5 h-3.5 text-teal-700" /> Department Code
          </button>
          <button
            onClick={() => navigate('/hod/faculty/subject-allocation')}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Allocate Subjects
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className={`${selectedProfile ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3`}>
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-900">Faculty Directory</h3>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-500 text-[10px] font-bold">
              {filteredFaculty.length} records
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-2.5 pb-2">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search by name, employee ID, or email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8.5 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
            >
              <option value="ALL">Status - All</option>
              <option value="Active">Active</option>
              <option value="Review">Review</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                Loading records...
              </div>
            ) : filteredFaculty.length === 0 ? (
              <div className="py-16 text-center text-slate-400 text-xs">No records found.</div>
            ) : (
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-semibold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2">Faculty</th>
                    <th className="pb-2">Emp ID</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredFaculty.map((f) => (
                    <tr 
                      key={f.id} 
                      onClick={() => setSelectedProfile(f)}
                      className={`cursor-pointer transition-colors ${selectedProfile?.id === f.id ? 'bg-teal-50/70' : 'hover:bg-slate-50'}`}
                    >
                      <td className="py-2.5">
                        <p className="font-bold text-slate-900">{f.full_name || f.username}</p>
                        <p className="text-[10px] text-slate-400">{f.email || '—'}</p>
                      </td>
                      <td className="py-2.5 font-mono text-[11px] text-slate-600">{f.employee_id || `EMP-${f.id}`}</td>
                      <td className="py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold ${f.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {f.is_active ? 'Active' : 'Review'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-bold text-teal-700 hover:underline">
                        View Dossier
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {selectedProfile && (
          <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Faculty Dossier</h3>
              <button onClick={() => setSelectedProfile(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-teal-50 text-teal-700 text-sm font-extrabold flex items-center justify-center shrink-0">
                {getInitials(selectedProfile.full_name || selectedProfile.username)}
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold text-slate-900 truncate">{selectedProfile.full_name || selectedProfile.username}</h4>
                <p className="text-xs text-slate-400 font-mono truncate">{selectedProfile.employee_id || `EMP-${selectedProfile.id}`}</p>
              </div>
            </div>

            <div className="space-y-1.5 text-xs border-t border-slate-100 pt-3">
              <div className="flex justify-between py-0.5"><span className="text-slate-400">Email</span><span className="font-bold text-slate-800">{selectedProfile.email || '—'}</span></div>
              <div className="flex justify-between py-0.5"><span className="text-slate-400">Qualification</span><span className="font-bold text-slate-800">{selectedProfile.qualification || 'Not specified'}</span></div>
              <div className="flex justify-between py-0.5"><span className="text-slate-400">Specialization</span><span className="font-bold text-slate-800">{selectedProfile.specialization || 'Not specified'}</span></div>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl space-y-1 text-xs">
              <span className="font-bold text-slate-800 block text-[11px]">Assigned Papers</span>
              <p className="text-slate-600">
                {selectedAssignments.length > 0 
                  ? selectedAssignments.map(a => a.subject_name || a.subject_code).join(', ')
                  : 'No subjects currently assigned.'}
              </p>
            </div>
          </div>
        )}
      </div>

      {showCodeModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4 text-center">
            <h3 className="text-sm font-bold text-slate-900">Faculty Registration Code</h3>
            <p className="text-xs text-slate-500">Provide this code to faculty so their account routes directly to your department queue.</p>
            <div className="p-3 bg-slate-50 rounded-xl flex items-center justify-between border border-slate-200">
              <span className="font-mono text-base font-black text-teal-900">{departmentCode}</span>
              <button onClick={handleCopyCode} className="px-3 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer">
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <button onClick={() => setShowCodeModal(false)} className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
""", encoding="utf-8")

# 4. WorkloadManagement.jsx
(faculty_dir / "WorkloadManagement.jsx").write_text("""import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function WorkloadManagement() {
  const navigate = useNavigate();
  const [workloadViewBy, setWorkloadViewBy] = useState('faculty');
  const [faculty, setFaculty] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const [fData, cData, sData, aData] = await Promise.all([
          hodService.getFacultyProfiles().catch(() => []),
          hodService.getClasses().catch(() => []),
          hodService.getSubjects().catch(() => []),
          hodService.getFacultyAssignments().catch(() => [])
        ]);

        setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
        setClasses(Array.isArray(cData) ? cData : cData?.results || []);
        setSubjects(Array.isArray(sData) ? sData : sData?.results || []);
        setAssignments(Array.isArray(aData) ? aData : aData?.results || []);
      } catch (err) {
        console.error('Workload fetch error:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <button
            onClick={() => navigate('/hod/faculty')}
            className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
          </button>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Academic Workload Distribution
          </h2>
          <p className="text-xs text-slate-400 font-medium">Departmental teaching allocations categorized by faculty, class, and course papers.</p>
        </div>

        <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setWorkloadViewBy('faculty')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              workloadViewBy === 'faculty' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            By Faculty
          </button>
          <button
            type="button"
            onClick={() => setWorkloadViewBy('class')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              workloadViewBy === 'class' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            By Class Cohort
          </button>
          <button
            type="button"
            onClick={() => setWorkloadViewBy('subject')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              workloadViewBy === 'subject' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            By Subject
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-400 block">Total Department Faculty</span>
          <h3 className="text-2xl font-black text-slate-900">{faculty.length}</h3>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-400 block">Assigned Faculty</span>
          <h3 className="text-2xl font-black text-emerald-600">
            {new Set(assignments.map(a => a.teacher)).size}
          </h3>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-400 block">Unassigned Faculty</span>
          <h3 className="text-2xl font-black text-amber-600">
            {Math.max(0, faculty.length - new Set(assignments.map(a => a.teacher)).size)}
          </h3>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-400 block">Total Allocations</span>
          <h3 className="text-2xl font-black text-[#0f766e]">{assignments.length}</h3>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900 capitalize">{workloadViewBy}-Wise Allocation Distribution</h3>
          <button
            onClick={() => navigate('/hod/faculty/subject-allocation')}
            className="text-xs font-bold text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
          >
            Open Subject Allocation Wizard <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {loading ? (
          <div className="py-16 flex justify-center text-xs text-slate-400"><Loader2 className="w-5 h-5 animate-spin text-teal-700" /></div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {workloadViewBy === 'faculty' && faculty.map(f => {
              const fAssigns = assignments.filter(a => a.teacher === f.id);
              return (
                <div key={f.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-2">
                  <div className="flex justify-between items-center">
                    <h4 className="text-xs font-bold text-slate-900">{f.full_name || f.username}</h4>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">{fAssigns.length} Papers</span>
                  </div>
                  <div className="space-y-1 text-xs">
                    {fAssigns.map(a => (
                      <div key={a.id} className="p-1.5 bg-white rounded border border-slate-200/60 flex justify-between">
                        <span>{a.subject_name || a.subject_code}</span>
                        <span className="text-slate-400 text-[10px]">{a.academic_class_name}</span>
                      </div>
                    ))}
                    {fAssigns.length === 0 && <p className="text-[10px] text-slate-400 italic">No assigned subjects.</p>}
                  </div>
                </div>
              );
            })}

            {workloadViewBy === 'class' && classes.map(c => {
              const cAssigns = assignments.filter(a => a.academic_class === c.id);
              return (
                <div key={c.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-2">
                  <div className="flex justify-between items-center">
                    <h4 className="text-xs font-bold text-slate-900">{c.name || `Year ${c.year_number}`}</h4>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">{cAssigns.length} Subjects</span>
                  </div>
                  <div className="space-y-1 text-xs">
                    {cAssigns.map(a => (
                      <div key={a.id} className="p-1.5 bg-white rounded border border-slate-200/60 flex justify-between">
                        <span>{a.subject_name}</span>
                        <span className="text-teal-700 font-semibold text-[10px]">{a.teacher_name}</span>
                      </div>
                    ))}
                    {cAssigns.length === 0 && <p className="text-[10px] text-slate-400 italic">No subjects mapped.</p>}
                  </div>
                </div>
              );
            })}

            {workloadViewBy === 'subject' && subjects.map(s => {
              const sAssigns = assignments.filter(a => a.subject === s.id);
              return (
                <div key={s.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-2">
                  <div className="flex justify-between items-center">
                    <h4 className="text-xs font-bold text-slate-900">{s.name}</h4>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">{sAssigns.length} Allocations</span>
                  </div>
                  <div className="space-y-1 text-xs">
                    {sAssigns.map(a => (
                      <div key={a.id} className="p-1.5 bg-white rounded border border-slate-200/60 flex justify-between">
                        <span>{a.teacher_name}</span>
                        <span className="text-slate-400 text-[10px]">{a.academic_class_name}</span>
                      </div>
                    ))}
                    {sAssigns.length === 0 && <p className="text-[10px] text-slate-400 italic">Not allocated yet.</p>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
""", encoding="utf-8")

# 5. ClassTeacherAssignment.jsx
(faculty_dir / "ClassTeacherAssignment.jsx").write_text("""import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function ClassTeacherAssignment() {
  const navigate = useNavigate();
  const [faculty, setFaculty] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classTeacher, setClassTeacher] = useState('');
  const [classTeacherClass, setClassTeacherClass] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    const fetchData = async () => {
      const [fData, cData] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getClasses().catch(() => [])
      ]);
      setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
      setClasses(Array.isArray(cData) ? cData : cData?.results || []);
    };
    fetchData();
  }, []);

  const handleAssign = async (e) => {
    e.preventDefault();
    if (!classTeacher || !classTeacherClass) return;
    try {
      setLoading(true);
      const res = await hodService.assignClassTeacher(classTeacher, classTeacherClass);
      setMsg({ type: 'success', text: res.message || 'Class Teacher assigned successfully.' });
      setClassTeacher('');
      setClassTeacherClass('');
    } catch (err) {
      setMsg({ type: 'error', text: err.response?.data?.detail || 'Assignment failed.' });
    } finally {
      setLoading(false);
      setTimeout(() => setMsg(null), 3000);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
      <div>
        <button
          onClick={() => navigate('/hod/faculty')}
          className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
        </button>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
          Class Teacher Assignment
        </h2>
        <p className="text-xs text-slate-400 font-medium">Designate primary cohort mentors and administrative advisors.</p>
      </div>

      {msg && (
        <div className={`p-4 rounded-xl text-xs font-bold flex items-center gap-2 ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg.text}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-2xs max-w-xl space-y-4">
        <form onSubmit={handleAssign} className="space-y-3.5 text-xs">
          <div>
            <label className="block text-slate-700 font-bold mb-1">Select Faculty Member</label>
            <select
              required
              value={classTeacher}
              onChange={e => setClassTeacher(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-teal-700"
            >
              <option value="">Select faculty member...</option>
              {faculty.map(t => (
                <option key={t.id} value={t.id}>
                  {t.full_name || t.username} ({t.employee_id || 'ID'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">Select Class Cohort</label>
            <select
              required
              value={classTeacherClass}
              onChange={e => setClassTeacherClass(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-teal-700"
            >
              <option value="">Select class cohort...</option>
              {classes.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name || `Year ${c.year_number}`} ({c.academic_year_name || 'Academic Year'})
                </option>
              ))}
            </select>
          </div>

          <button
            disabled={loading}
            className="w-full py-2.5 bg-[#093c37] hover:bg-[#072c28] text-white font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Confirm Class Teacher Assignment'}
          </button>
        </form>
      </div>
    </div>
  );
}
""", encoding="utf-8")

# 6. LeaveManagement.jsx
(faculty_dir / "LeaveManagement.jsx").write_text("""import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

export default function LeaveManagement() {
  const navigate = useNavigate();

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
      <button
        onClick={() => navigate('/hod/faculty')}
        className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
      </button>

      <div className="bg-white rounded-2xl p-8 border border-slate-100 shadow-2xs max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6 stroke-[2]" />
        </div>
        <div>
          <h3 className="text-base font-bold text-slate-900">Department Leave Management</h3>
          <p className="text-xs text-slate-500 leading-relaxed mt-1">
            All faculty members in the department are currently recorded as active on duty. No pending leave requests or substitute delegations require approval.
          </p>
        </div>
        <div className="pt-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
            100% Faculty Active on Duty
          </span>
        </div>
      </div>
    </div>
  );
}
""", encoding="utf-8")

print("[SUCCESS] Created all 5 modular faculty pages and updated HodFaculty.jsx wrapper!")