import React, { useState, useEffect } from 'react';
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
  const [classTeachers, setClassTeachers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  const loadHubData = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const [fData, aData, cData, ctData] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getFacultyAssignments().catch(() => []),
        hodService.getClasses().catch(() => []),
        hodService.getClassTeacherAssignments?.().catch(() => []) || Promise.resolve([])
      ]);

      setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
      setAssignments(Array.isArray(aData) ? aData : aData?.results || []);
      setClasses(Array.isArray(cData) ? cData : cData?.results || []);
      setClassTeachers(Array.isArray(ctData) ? ctData : ctData?.results || []);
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

      {/* 5 Cards Grid Layout */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5 sm:gap-6">
        {/* Card 1: Teachers Profiles */}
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
              View employee records, designations, academic qualifications, and departmental contact info.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/profiles')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Open directory <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 2: Workload Management */}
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
              Analyze teaching workload by faculty member, class cohort, or subject to ensure balance.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/workload')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Inspect workload <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 3: Subject Allocation */}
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
              Launch the 3-step Subject Allocation Wizard to map semester basket subjects to instructors.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/subject-allocation')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Allocate subjects <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 4: Class Teacher Assignment (NEW PROMINENT CARD) */}
        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                <GraduationCap className="w-5 h-5 stroke-[2]" />
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800">
                {classTeachers.length} Active
              </span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1.5">Class Teacher Assignment</h3>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              Designate primary cohort mentors and administrative class advisors for student batches.
            </p>
          </div>
          <button
            onClick={() => navigate('/hod/faculty/class-teacher')}
            className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            Manage assignments <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 5: Leave Management */}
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
    </div>
  );
}