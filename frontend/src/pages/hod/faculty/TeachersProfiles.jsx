import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Search, 
  Plus, 
  ArrowLeft, 
  CheckCircle2, 
  FileText, 
  Calendar, 
  Building, 
  Mail, 
  Phone, 
  Briefcase, 
  GraduationCap, 
  BookOpen, 
  Pencil, 
  Loader2, 
  Bell, 
  X, 
  Save,
  UserCheck,
  AlertCircle,
  Sparkles
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import SquareTimetableGrid from '../../../components/timetable/SquareTimetableGrid';

export default function TeachersProfiles() {
  const navigate = useNavigate();

  // Mode: 'DIRECTORY' | 'DETAIL'
  const [viewMode, setViewMode] = useState('DIRECTORY');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Directory Data
  const [facultyList, setFacultyList] = useState([]);
  const [directoryStats, setDirectoryStats] = useState({
    total_faculty: 0,
    active_profiles: 0,
    pending_review: 0,
    completion_percentage: 100
  });

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Selected Faculty for Detailed View
  const [selectedFaculty, setSelectedFaculty] = useState(null);
  const [timetablePeriods, setTimetablePeriods] = useState([]);

  // Edit Profile Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone_number: '',
    qualification: '',
    specialization: ''
  });

  const getInitials = (name) => {
    if (!name) return 'TR';
    const clean = name.replace(/^(Dr\.|Mr\.|Ms\.|Prof\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // Load Directory Data
  const loadFacultyData = async () => {
    try {
      setLoading(true);
      const [listRes, statsRes] = await Promise.all([
        hodService.getFacultyProfiles(),
        hodService.getFacultyDirectoryStats()
      ]);

      setFacultyList(listRes || []);
      if (statsRes) {
        setDirectoryStats(statsRes);
      }
    } catch (err) {
      console.error('Failed to load faculty directory:', err);
      setFeedback({ type: 'error', text: 'Unable to load teachers list. Please refresh the page.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFacultyData();
  }, []);

  // Filtered List for Table
  const filteredFaculty = useMemo(() => {
    return facultyList.filter(f => {
      const matchSearch = !searchQuery.trim() || 
        f.full_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.employee_id?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.department_name?.toLowerCase().includes(searchQuery.toLowerCase());

      const matchStatus = statusFilter === 'ALL' || 
        (statusFilter === 'ACTIVE' && f.is_active) || 
        (statusFilter === 'INACTIVE' && !f.is_active);

      return matchSearch && matchStatus;
    });
  }, [facultyList, searchQuery, statusFilter]);

  // Click row -> Load detailed profile & period definitions
  const handleOpenDetail = async (facultyId) => {
    try {
      setLoading(true);
      const [detail, periodsRes] = await Promise.all([
        hodService.getFacultyDetail(facultyId),
        hodService.getPeriods ? hodService.getPeriods().catch(() => []) : Promise.resolve([]),
      ]);
      setSelectedFaculty(detail);
      setTimetablePeriods(Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || []);
      setViewMode('DETAIL');
    } catch {
      setFeedback({ type: 'error', text: 'Could not open teacher details. Please try again.' });
    } finally {
      setLoading(false);
    }
  };

  // Open Edit Profile Modal
  const handleOpenEdit = () => {
    if (!selectedFaculty) return;
    setEditForm({
      first_name: selectedFaculty.first_name || '',
      last_name: selectedFaculty.last_name || '',
      email: selectedFaculty.email || '',
      phone_number: selectedFaculty.phone_number || '',
      qualification: selectedFaculty.qualification || '',
      specialization: selectedFaculty.specialization || ''
    });
    setShowEditModal(true);
  };

  // Save Profile Edit
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!selectedFaculty) return;

    try {
      setSaving(true);
      const updated = await hodService.updateFacultyProfile(selectedFaculty.id, {
        qualification: editForm.qualification,
        specialization: editForm.specialization,
        user: {
          first_name: editForm.first_name,
          last_name: editForm.last_name,
          email: editForm.email
        }
      });

      setSelectedFaculty(updated);
      setShowEditModal(false);
      setFeedback({ type: 'success', text: 'Teacher profile updated successfully.' });
      await loadFacultyData();
    } catch {
      setFeedback({ type: 'error', text: 'Failed to save changes. Please verify input data.' });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 3500);
    }
  };

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-6 pb-20 animate-fadeIn font-sans text-slate-800">
      
      {/* 1. Global Navigation Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-700 uppercase tracking-wider">
            <Building className="w-3.5 h-3.5" />
            <span>
              {selectedFaculty?.department_name || facultyList[0]?.department_name || 'Department Faculty Records'}
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-0.5">
            {viewMode === 'DIRECTORY' ? 'Department Faculty Members' : selectedFaculty?.full_name}
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>Academic Year: 2026–27</span>
          </div>
          <button className="p-2 bg-white border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 shadow-2xs cursor-pointer transition">
            <Bell className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* FACULTY SUB-NAVIGATION TABS (Active: Teacher Profiles)                    */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* FACULTY SUB-NAVIGATION TABS (Active: Teacher Profiles)                    */}
      {/* ========================================================================= */}
      <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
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
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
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
    onClick={() => navigate('/hod/faculty/class-teacher')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Class Teacher Assignment
  </button>
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/leave')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Leave Management
  </button>
</div>

      {feedback && (
        <div className={`p-4 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" /> : <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: TEACHERS DIRECTORY                                               */}
      {/* ========================================================================= */}
      {viewMode === 'DIRECTORY' && (
        <div className="space-y-6 animate-fadeIn">
          
          {/* Action Row & Subtitle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500 max-w-xl">
              View teaching workloads, qualifications, and direct contact details for all appointed department teachers.
            </p>
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/pending')}
              className="flex items-center justify-center gap-2 px-4 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[3]" /> Add New Teacher
            </button>
          </div>

          {/* 3 Metric Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Total Department Teachers</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.total_faculty}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Appointed for current batches
              </p>
            </div>

            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Verified & Teaching</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.active_profiles}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1">
                {directoryStats.completion_percentage}% records complete
              </p>
            </div>

            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Profile Updates Needed</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.pending_review}</h4>
              <p className="text-[11px] font-bold text-amber-600 mt-1">
                {directoryStats.pending_review > 0 ? 'Requires attention / contact update' : 'All profiles up to date'}
              </p>
            </div>
          </div>

          {/* Directory Card & Table */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Registered Faculty Members</h3>
                <p className="text-xs text-slate-400 mt-0.5">Click on any teacher's row to inspect detailed teaching assignments and profile.</p>
              </div>
              <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-bold w-fit">
                Showing {filteredFaculty.length} of {facultyList.length}
              </span>
            </div>

            {/* Search & Filter Controls */}
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search by teacher name, ID, or email address..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
                />
              </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                {facultyList[0]?.department_code && (
                  <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-600">
                    Dept: <strong className="text-slate-800 font-bold">{facultyList[0].department_code}</strong>
                  </div>
                )}

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-700 outline-none cursor-pointer flex-1 sm:flex-initial"
                >
                  <option value="ALL">Status: All Teachers</option>
                  <option value="ACTIVE">Active Only</option>
                  <option value="INACTIVE">Needs Update Only</option>
                </select>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[750px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                    <th className="py-2.5 px-3">TEACHER NAME & CONTACT</th>
                    <th className="py-2.5 px-3">EMPLOYEE ID</th>
                    <th className="py-2.5 px-3">DEPARTMENT</th>
                    <th className="py-2.5 px-3">DESIGNATION / ROLE</th>
                    <th className="py-2.5 px-3 text-right">PROFILE STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                        <span>Fetching teacher profiles...</span>
                      </td>
                    </tr>
                  ) : filteredFaculty.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400 space-y-1">
                        <p className="font-bold text-slate-600">No teachers found</p>
                        <p className="text-[11px]">No faculty records matched "{searchQuery}". Try a different keyword.</p>
                      </td>
                    </tr>
                  ) : (
                    filteredFaculty.map((f, idx) => (
                      <tr 
                        key={`faculty-row-${f.id || idx}`}
                        onClick={() => handleOpenDetail(f.id)}
                        className="hover:bg-teal-50/30 transition cursor-pointer group"
                      >
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-xs flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                              {getInitials(f.full_name)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 text-xs truncate group-hover:text-teal-800 transition-colors">
                                {f.full_name}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">{f.email || 'No email recorded'}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 font-mono font-medium text-slate-700">{f.employee_id || '—'}</td>
                        <td className="py-3.5 px-3 font-semibold text-slate-700">{f.department_code || '—'}</td>
                        <td className="py-3.5 px-3 font-medium text-slate-600">{f.designation || 'Faculty'}</td>
                        <td className="py-3.5 px-3 text-right">
                          <span className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold ${
                            f.is_active 
                              ? 'bg-[#e4f7f4] text-[#107b70]' 
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}>
                            {f.is_active ? 'Active' : 'Incomplete'}
                          </span>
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
      {/* VIEW 2: TEACHER PROFILE DETAIL                                            */}
      {/* ========================================================================= */}
      {viewMode === 'DETAIL' && selectedFaculty && (
        <div className="space-y-6 animate-fadeIn">
          
          {/* Back Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-100 shadow-2xs">
            <button
              type="button"
              onClick={() => setViewMode('DIRECTORY')}
              className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-teal-800 cursor-pointer transition w-fit"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Teachers List
            </button>

            <button
              type="button"
              onClick={handleOpenEdit}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer self-start sm:self-auto"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit Profile Details
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Left 8 Columns: Main Information & Academic Responsibilities */}
            <div className="lg:col-span-8 bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
              
              {/* Profile Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-6 border-b border-slate-100">
                <div className="w-16 h-16 rounded-3xl bg-[#dcf4f1] text-[#107b70] font-black text-2xl flex items-center justify-center shrink-0">
                  {getInitials(selectedFaculty.full_name)}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xl font-bold text-slate-900">{selectedFaculty.full_name}</h3>
                    <span className="px-2.5 py-0.5 bg-[#e4f7f4] text-[#107b70] rounded-full text-[10px] font-bold">Active Staff</span>
                    <span className="px-2.5 py-0.5 bg-slate-100 text-slate-600 rounded-full text-[10px] font-bold">Full-Time Faculty</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {selectedFaculty.designation || 'Faculty'}
                    {selectedFaculty.department_name ? ` · ${selectedFaculty.department_name}` : ''}
                  </p>
                </div>
              </div>

              {/* 4 Quick Metadata Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Employee ID</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 font-mono">{selectedFaculty.employee_id || '—'}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Department</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">{selectedFaculty.department_code || selectedFaculty.department_name || '—'}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Position</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 truncate">{selectedFaculty.designation || 'Faculty'}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Date of Joining</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">
                    {selectedFaculty.joining_date || '—'}
                  </p>
                </div>
              </div>

              {/* Contact Information */}
              <div className="space-y-3 pt-2">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Direct Contacts</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400 flex items-center gap-1.5"><Mail className="w-3.5 h-3.5" /> Email Address</span>
                    <span className="font-semibold text-slate-800 truncate max-w-[180px]">{selectedFaculty.email || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400 flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" /> Phone Number</span>
                    <span className="font-semibold text-slate-800">{selectedFaculty.phone_number || '—'}</span>
                  </div>
                </div>
              </div>

              {/* Real Working Hours & Leave Metrics */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Working Hours, Assignments &amp; Leave Balance</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 bg-slate-50/80 rounded-2xl space-y-1">
                    <span className="text-slate-400 text-[11px] block">Working Hours</span>
                    <strong className="text-base font-black text-slate-900 block">
                      {selectedFaculty.working_hours?.total_weekly_hours ?? 0} hrs
                    </strong>
                    <p className="text-[10.5px] text-teal-700 font-semibold">
                      {selectedFaculty.working_hours?.base_weekly_periods ?? 0} reg + {selectedFaculty.working_hours?.substituted_periods ?? 0} sub
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50/80 rounded-2xl space-y-1">
                    <span className="text-slate-400 text-[11px] block">Leave Taken</span>
                    <strong className="text-base font-black text-slate-900 block">
                      {selectedFaculty.leave_summary?.leave_taken ?? 0} days
                    </strong>
                    <p className="text-[10.5px] text-slate-500 font-semibold">
                      This month: {selectedFaculty.leave_summary?.monthly_leave_days ?? 0}d
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50/80 rounded-2xl space-y-1">
                    <span className="text-slate-400 text-[11px] block">Leave Balance</span>
                    <strong className="text-base font-black text-[#085447] block">
                      {selectedFaculty.leave_summary?.remaining_leave !== null && selectedFaculty.leave_summary?.remaining_leave !== undefined
                        ? `${selectedFaculty.leave_summary.remaining_leave} days`
                        : '—'}
                    </strong>
                    <p className="text-[10.5px] text-slate-500 font-semibold">
                      {selectedFaculty.leave_summary?.total_quota !== null && selectedFaculty.leave_summary?.total_quota !== undefined
                        ? `Quota: ${selectedFaculty.leave_summary.total_quota}d`
                        : 'Quota not configured'}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50/80 rounded-2xl space-y-1">
                    <span className="text-slate-400 text-[11px] block">Assigned Load</span>
                    <strong className="text-base font-black text-slate-900 block">
                      {selectedFaculty.assigned_subjects_count || 0} Subj · {selectedFaculty.assigned_classes_count || 0} Cls
                    </strong>
                    <p className="text-[10.5px] text-teal-700 font-semibold">Active allocations</p>
                  </div>
                </div>
              </div>

              {/* Weekly Timetable Schedule (Including Substituted Periods) */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Weekly Timetable Schedule</h4>
                <SquareTimetableGrid
                  slots={selectedFaculty.timetable_schedule || []}
                  periods={timetablePeriods}
                  showTeacher={false}
                  showClassLabel={true}
                  emptyLabel="Free"
                />
              </div>

              {/* Uploaded Documents */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Official Documents & Records</h4>
                <div className="space-y-2">
                  {(selectedFaculty.documents || []).length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 italic">No additional documents uploaded for this profile.</p>
                  ) : (
                    selectedFaculty.documents.map((doc, idx) => (
                      <div key={`doc-${idx}`} className="flex items-center justify-between p-3 bg-slate-50/70 border border-slate-100 rounded-2xl text-xs">
                        <div className="flex items-center gap-2.5">
                          <FileText className="w-4 h-4 text-teal-700" />
                          <span className="font-bold text-slate-800">{doc.title}</span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {doc.status} · {doc.date}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

            </div>

            {/* Right 4 Columns: Academic Background & Specific Course Allocations */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Academic Background</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">Qualifications, specialization, and teaching assignments.</p>
                </div>

                <div className="space-y-3 text-xs divide-y divide-slate-100">
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Highest Degree</span>
                    <span className="font-bold text-slate-900">{selectedFaculty.qualification || '—'}</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Specialization</span>
                    <span className="font-bold text-slate-900">{selectedFaculty.specialization || '—'}</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Leave Requests</span>
                    <span className="font-bold text-slate-900">
                      {selectedFaculty.leave_summary?.total_requests ?? 0} ({selectedFaculty.leave_summary?.approved_count ?? 0} approved)
                    </span>
                  </div>
                </div>

                {/* Assigned Courses List */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Courses Handled</p>
                  <p className="text-xs text-slate-700 leading-relaxed font-semibold">
                    {selectedFaculty.assigned_subjects?.length > 0
                      ? selectedFaculty.assigned_subjects.map(s => `${s.code ? `${s.code} · ` : ''}${s.name}`).join(', ')
                      : 'No subjects allocated yet'
                    }
                  </p>
                </div>

                {/* Assigned Classes */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned Classes</p>
                  <p className="text-xs text-slate-700 leading-relaxed font-semibold">
                    {selectedFaculty.assigned_classes?.length > 0
                      ? selectedFaculty.assigned_classes.map(c => c.class_name).join(', ')
                      : 'No classes assigned yet'
                    }
                  </p>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT PROFILE MODAL                                                        */}
      {/* ========================================================================= */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl animate-scaleIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900">Update Teacher Information</h3>
                <p className="text-xs text-slate-400 mt-0.5">Edit personal and qualification details for {selectedFaculty.full_name}.</p>
              </div>
              <button 
                type="button" 
                onClick={() => setShowEditModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">First Name</label>
                  <input
                    type="text"
                    value={editForm.first_name}
                    onChange={(e) => setEditForm(prev => ({ ...prev, first_name: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Last Name</label>
                  <input
                    type="text"
                    value={editForm.last_name}
                    onChange={(e) => setEditForm(prev => ({ ...prev, last_name: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm(prev => ({ ...prev, email: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Educational Qualification</label>
                <input
                  type="text"
                  placeholder="e.g. PhD Computer Science, MCA"
                  value={editForm.qualification}
                  onChange={(e) => setEditForm(prev => ({ ...prev, qualification: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Area of Specialization</label>
                <input
                  type="text"
                  placeholder="e.g. Machine Learning, Cloud Computing"
                  value={editForm.specialization}
                  onChange={(e) => setEditForm(prev => ({ ...prev, specialization: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}