import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Users, 
  Search, 
  ArrowLeft, 
  Calendar, 
  Building, 
  BookOpen, 
  BarChart3, 
  Loader2, 
  Bell, 
  Plus, 
  CheckCircle2, 
  TrendingUp 
} from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function WorkloadManagement() {
  const navigate = useNavigate();

  // Mode: 'SUMMARY_LIST' (Image 3) | 'DETAILED_VIEW' (Image 4)
  const [viewMode, setViewMode] = useState('SUMMARY_LIST');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Faculty Workload List
  const [facultyList, setFacultyList] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Selected Faculty for Detailed Workload Chart (Image 4)
  const [selectedWorkload, setSelectedWorkload] = useState(null);

  // Load All Faculty Workloads
  const loadWorkloads = async () => {
    try {
      setLoading(true);
      const res = await hodService.getFacultyProfiles();
      setFacultyList(res || []);
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load faculty workloads.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkloads();
  }, []);

  const filteredFaculty = useMemo(() => {
    return facultyList.filter(f => {
      return !searchQuery.trim() || 
        f.full_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.department_name?.toLowerCase().includes(searchQuery.toLowerCase());
    });
  }, [facultyList, searchQuery]);

  // Click "View Summary" -> Load Detailed Chart & breakdown (Image 4)
  const handleOpenDetailedWorkload = async (facultyId) => {
    try {
      setLoading(true);
      const data = await hodService.getFacultyWorkloadDetail(facultyId);
      setSelectedWorkload(data);
      setViewMode('DETAILED_VIEW');
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load detailed workload summary.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-6 pb-20 animate-fadeIn font-sans text-slate-800">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Faculty Management
          </p>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">
            Workload
          </h2>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/hod/faculty/subject-allocation')}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[3]" /> Assign workload
          </button>

          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>2026–27</span>
          </div>
          <button className="p-2 bg-white border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 shadow-2xs">
            <Bell className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* FACULTY SUB-NAVIGATION TABS (ആക്ടീവ് ടാബ്: Workload)                      */}
      {/* ========================================================================= */}
      <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
        <button 
          type="button"
          onClick={() => navigate('/hod/faculty')} 
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Overview
        </button>
        <button 
          type="button"
          onClick={() => navigate('/hod/faculty/profiles')} 
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Teacher Profiles
        </button>
        <button 
          type="button"
          onClick={() => navigate('/hod/faculty/workload')} 
          className="pb-3 border-b-2 border-[#107b70] text-[#107b70] font-black cursor-pointer whitespace-nowrap"
        >
          Workload
        </button>
        <button 
          type="button"
          onClick={() => navigate('/hod/faculty/subject-allocation')} 
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Subject Allocation
        </button>
        <button 
          type="button"
          onClick={() => navigate('/hod/faculty/class-teacher-assignment')} 
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Class Teacher Assignment
        </button>
      </div>

      {feedback && (
        <div className={`p-4 rounded-2xl text-xs font-bold transition-all ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: WORKLOAD SUMMARY LIST                                            */}
      {/* ========================================================================= */}
      {viewMode === 'SUMMARY_LIST' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5 animate-fadeIn">
          
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Workload Monitoring</p>
            <h3 className="text-2xl font-black text-slate-900 tracking-tight">Workload</h3>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900">Workload summary</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Weekly teaching periods, total workload, and distribution across assigned subjects and classes.
              </p>
            </div>

            {/* Search Bar */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search subject, faculty, or class"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
              />
            </div>

            {/* Table */}
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[750px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                    <th className="py-2.5 px-3">FACULTY NAME</th>
                    <th className="py-2.5 px-3">ASSIGNED SUBJECTS</th>
                    <th className="py-2.5 px-3">WEEKLY TEACHING PERIODS</th>
                    <th className="py-2.5 px-3">TOTAL WORKLOAD</th>
                    <th className="py-2.5 px-3 text-right">VIEW SUMMARY</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                        <span>Calculating workload records...</span>
                      </td>
                    </tr>
                  ) : filteredFaculty.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400">
                        No faculty workload records found.
                      </td>
                    </tr>
                  ) : (
                    filteredFaculty.map((f, idx) => (
                      <tr key={`workload-row-${f.id || idx}`} className="hover:bg-slate-50/70 transition">
                        <td className="py-3.5 px-3 font-bold text-slate-900">{f.full_name}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-700">{f.assigned_subjects_count || 0}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-700">{f.weekly_teaching_periods || 0}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-700">{f.total_workload || 0}</td>
                        <td className="py-3.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenDetailedWorkload(f.id)}
                            className="inline-block px-4 py-1.5 bg-[#e4f7f4] hover:bg-[#d0f2ec] text-[#107b70] rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: DETAILED WORKLOAD & CHART                                         */}
      {/* ========================================================================= */}
      {viewMode === 'DETAILED_VIEW' && selectedWorkload && (
        <div className="space-y-6 animate-fadeIn">
          
          {/* Header & Back Action */}
          <div>
            <button
              type="button"
              onClick={() => setViewMode('SUMMARY_LIST')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-teal-700 mb-2 cursor-pointer transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to workload summary
            </button>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Workload Monitoring</p>
            <h3 className="text-2xl font-black text-slate-900 tracking-tight">Workload</h3>
          </div>

          {/* 4 Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Faculty name</p>
              <h4 className="text-lg font-black text-slate-900 mt-1 truncate">{selectedWorkload.faculty.name}</h4>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Department</p>
              <h4 className="text-lg font-black text-slate-900 mt-1">{selectedWorkload.faculty.department}</h4>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned subjects</p>
              <h4 className="text-lg font-black text-slate-900 mt-1">{selectedWorkload.summary.assigned_subjects_count} subjects</h4>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned classes</p>
              <h4 className="text-lg font-black text-slate-900 mt-1">{selectedWorkload.summary.assigned_classes_count} classes</h4>
            </div>
          </div>

          {/* Main 2 Column Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Left 7 Columns */}
            <div className="lg:col-span-7 bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Workload summary</h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Weekly teaching periods, total workload, and distribution across assigned subjects and classes.
                </p>
              </div>

              {/* 3 Metric Boxes */}
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-slate-50 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Weekly teaching periods</p>
                  <p className="text-2xl font-black text-slate-900 mt-1">{selectedWorkload.summary.weekly_teaching_periods}</p>
                </div>
                <div className="bg-slate-50 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Total workload</p>
                  <p className="text-2xl font-black text-slate-900 mt-1">{selectedWorkload.summary.total_workload}</p>
                </div>
                <div className="bg-teal-50/50 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-teal-700 uppercase">Workload status</p>
                  <p className="text-2xl font-black text-teal-900 mt-1">{selectedWorkload.summary.workload_status}</p>
                </div>
              </div>

              {/* Workload Distribution Progress Bars */}
              <div className="space-y-3 pt-2">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Workload distribution</h5>
                <div className="space-y-2">
                  <div className="space-y-1">
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div className="bg-[#107b70] h-full" style={{ width: `${selectedWorkload.distribution.core_percentage}%` }} />
                    </div>
                    <p className="text-[11px] font-bold text-slate-600">{selectedWorkload.distribution.core_percentage}% - {selectedWorkload.distribution.core_periods} periods</p>
                  </div>
                  <div className="space-y-1">
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div className="bg-slate-500 h-full" style={{ width: `${selectedWorkload.distribution.elective_percentage}%` }} />
                    </div>
                    <p className="text-[11px] font-bold text-slate-600">{selectedWorkload.distribution.elective_percentage}% - {selectedWorkload.distribution.elective_periods} periods</p>
                  </div>
                </div>
              </div>

              {/* Assigned Subjects */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Assigned subjects</h5>
                <div className="space-y-2 text-xs divide-y divide-slate-100">
                  {selectedWorkload.assigned_subjects.map((s, idx) => (
                    <div key={`sub-${idx}`} className="pt-2 flex items-center justify-between">
                      <span className="font-semibold text-slate-700">{s.name} ({s.code})</span>
                      <span className="font-bold text-slate-900">{s.periods} periods</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Assigned Classes */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Assigned classes</h5>
                <div className="space-y-2 text-xs divide-y divide-slate-100">
                  {selectedWorkload.assigned_classes.map((c, idx) => (
                    <div key={`cls-${idx}`} className="pt-2 flex items-center justify-between">
                      <span className="font-semibold text-slate-700">{c.class_name}</span>
                      <span className="font-bold text-slate-900">{c.periods} periods</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right 5 Columns: Workload Bar Chart */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Workload chart</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">Weekly teaching periods by subject for the current semester.</p>
                </div>

                <div className="bg-slate-50/70 border border-slate-100 rounded-3xl p-6">
                  <div className="h-48 flex items-end justify-center gap-6 px-4">
                    {selectedWorkload.chart_bars.map((bar, idx) => {
                      const colors = ['bg-[#107b70]', 'bg-slate-600', 'bg-[#7cd1c7]', 'bg-[#107b70]'];
                      const barColor = colors[idx % colors.length];

                      return (
                        <div key={`chart-bar-${idx}`} className="flex flex-col items-center gap-2 h-full justify-end group">
                          <div 
                            className={`w-9 ${barColor} rounded-t-xl transition-all duration-500 hover:opacity-80`}
                            style={{ height: `${bar.height_percentage}%` }}
                            title={`${bar.subject_name}: ${bar.periods} periods`}
                          />
                          <span className="text-[11px] font-bold text-slate-600">{bar.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-3 gap-2 mt-6 pt-4 border-t border-slate-200/60 text-center">
                    <div>
                      <p className="text-[9px] font-bold text-slate-400 uppercase">Weekly periods</p>
                      <p className="text-base font-black text-slate-900 mt-0.5">{selectedWorkload.summary.weekly_teaching_periods}</p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold text-slate-400 uppercase">Total workload</p>
                      <p className="text-base font-black text-slate-900 mt-0.5">{selectedWorkload.summary.total_workload}</p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold text-teal-700 uppercase">Status</p>
                      <p className="text-sm font-black text-teal-800 mt-0.5">{selectedWorkload.summary.workload_status}</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
                  <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Workload summary</h5>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Academic year</span>
                      <span className="font-bold text-slate-900">{selectedWorkload.summary.academic_year}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Semester</span>
                      <span className="font-bold text-slate-900">{selectedWorkload.summary.semester}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Workload status</span>
                      <span className="font-bold text-teal-800">{selectedWorkload.summary.workload_status}</span>
                    </div>
                  </div>
                </div>

              </div>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}