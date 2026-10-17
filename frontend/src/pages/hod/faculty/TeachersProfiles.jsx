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
  Save 
} from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function TeachersProfiles() {
  const navigate = useNavigate();

  // Mode: 'DIRECTORY' (Image 1) | 'DETAIL' (Image 2)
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

  // Selected Faculty for Detailed View (Image 2)
  const [selectedFaculty, setSelectedFaculty] = useState(null);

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
    if (!name) return 'FA';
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
      setFeedback({ type: 'error', text: 'Failed to load faculty directory.' });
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

  // Click row -> Load detailed profile (Image 2)
  const handleOpenDetail = async (facultyId) => {
    try {
      setLoading(true);
      const detail = await hodService.getFacultyDetail(facultyId);
      setSelectedFaculty(detail);
      setViewMode('DETAIL');
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load faculty profile.' });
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
      setFeedback({ type: 'success', text: 'Profile updated successfully.' });
      await loadFacultyData();
    } catch {
      setFeedback({ type: 'error', text: 'Failed to update profile.' });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 3000);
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
            Teachers Profiles
          </h2>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>2026–27</span>
          </div>
          <button className="p-2 bg-white border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 shadow-2xs">
            <Bell className="w-3.5 h-3.5" />
          </button>
        </div>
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
      {/* VIEW 1: TEACHERS DIRECTORY (EXACT MATCH FOR IMAGE 1 - image_332dc9.png)   */}
      {/* ========================================================================= */}
      {viewMode === 'DIRECTORY' && (
        <div className="space-y-6 animate-fadeIn">
          
          {/* Top Title & Add Faculty Button */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Faculty Directory</p>
              <h3 className="text-2xl font-black text-slate-900 tracking-tight">Teachers Profiles</h3>
            </div>
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/pending')}
              className="flex items-center gap-2 px-4 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer self-start sm:self-auto"
            >
              <Plus className="w-4 h-4 stroke-[3]" /> Add faculty
            </button>
          </div>

          {/* 3 Metrics Cards (Matching Image 1) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Total faculty</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.total_faculty}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1">Active department staff</p>
            </div>

            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Active profiles</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.active_profiles}</h4>
              <p className="text-[11px] font-bold text-teal-700 mt-1">{directoryStats.completion_percentage}% verified</p>
            </div>

            <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-xs font-semibold text-slate-400">Pending review</p>
              <h4 className="text-3xl font-black text-slate-900">{directoryStats.pending_review}</h4>
              <p className="text-[11px] font-bold text-amber-600 mt-1">Profiles requiring updates</p>
            </div>
          </div>

          {/* Directory Card & Table */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-slate-900">Faculty directory</h4>
                <p className="text-xs text-slate-400 mt-0.5">Search, filter, and review faculty records by department and status.</p>
              </div>
              <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-bold">
                {filteredFaculty.length} records
              </span>
            </div>

            {/* Search & Filter Controls (Matching Image 1) */}
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search faculty, employee ID, or department"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <select
                  value="BCA"
                  disabled
                  className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-700 outline-none"
                >
                  <option value="BCA">Department: BCA</option>
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="ALL">Status: All</option>
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Review</option>
                </select>
              </div>
            </div>

            {/* Table (Matching Image 1) */}
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[750px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                    <th className="py-2.5 px-3">FACULTY</th>
                    <th className="py-2.5 px-3">EMPLOYEE ID</th>
                    <th className="py-2.5 px-3">DEPARTMENT</th>
                    <th className="py-2.5 px-3">DESIGNATION</th>
                    <th className="py-2.5 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                        <span>Loading real faculty records...</span>
                      </td>
                    </tr>
                  ) : filteredFaculty.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-16 text-center text-slate-400">
                        No faculty profiles found matching your search.
                      </td>
                    </tr>
                  ) : (
                    filteredFaculty.map((f, idx) => (
                      <tr 
                        key={`faculty-row-${f.id || idx}`}
                        onClick={() => handleOpenDetail(f.id)}
                        className="hover:bg-slate-50/70 transition cursor-pointer"
                      >
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-xs flex items-center justify-center shrink-0">
                              {getInitials(f.full_name)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 text-xs truncate">{f.full_name}</p>
                              <p className="text-[11px] text-slate-400 truncate">{f.email || '—'}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 font-mono font-medium text-slate-700">{f.employee_id || '—'}</td>
                        <td className="py-3.5 px-3 font-semibold text-slate-700">{f.department_code || 'BCA'}</td>
                        <td className="py-3.5 px-3 font-medium text-slate-600">{f.designation}</td>
                        <td className="py-3.5 px-3 text-right">
                          <span className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold ${
                            f.is_active 
                              ? 'bg-[#e4f7f4] text-[#107b70]' 
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}>
                            {f.is_active ? 'Active' : 'Review'}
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
      {/* VIEW 2: FACULTY PROFILE DETAIL (EXACT MATCH FOR IMAGE 2 - image_332e1e.png)*/}
      {/* ========================================================================= */}
      {viewMode === 'DETAIL' && selectedFaculty && (
        <div className="space-y-6 animate-fadeIn">
          
          {/* Header & Back Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <button
                type="button"
                onClick={() => setViewMode('DIRECTORY')}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-teal-700 mb-2 cursor-pointer transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to faculty directory
              </button>
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Faculty Profile</p>
              <h3 className="text-2xl font-black text-slate-900 tracking-tight">{selectedFaculty.full_name}</h3>
            </div>

            <button
              type="button"
              onClick={handleOpenEdit}
              className="flex items-center gap-2 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer self-start sm:self-auto"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit profile
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Left 8 Columns: Profile Overview (Matching Image 2) */}
            <div className="lg:col-span-8 bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
              
              {/* Header Box */}
              <div className="flex items-center gap-4 pb-6 border-b border-slate-100">
                <div className="w-16 h-16 rounded-3xl bg-[#dcf4f1] text-[#107b70] font-black text-xl flex items-center justify-center shrink-0">
                  {getInitials(selectedFaculty.full_name)}
                </div>
                <div>
                  <h4 className="text-xl font-bold text-slate-900">{selectedFaculty.full_name}</h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {selectedFaculty.designation}, Department of {selectedFaculty.department_code || 'BCA'} · {selectedFaculty.employee_id}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="px-2.5 py-0.5 bg-[#e4f7f4] text-[#107b70] rounded-full text-[10px] font-bold">Active</span>
                    <span className="px-2.5 py-0.5 bg-slate-100 text-slate-600 rounded-full text-[10px] font-bold">Permanent</span>
                  </div>
                </div>
              </div>

              {/* 4 Cards (Employee ID, Department, Designation, Joining date) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Employee ID</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">{selectedFaculty.employee_id || 'EMP-1042'}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Department</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">{selectedFaculty.department_code || 'BCA'}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Designation</p>
                  <p className="text-xs font-bold text-slate-900 mt-1 truncate">{selectedFaculty.designation}</p>
                </div>
                <div className="bg-slate-50/70 rounded-2xl p-4">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Joining date</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">
                    {selectedFaculty.joining_date || '01 Aug 2018'}
                  </p>
                </div>
              </div>

              {/* Contact Information */}
              <div className="space-y-3 pt-2">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Contact information</h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400">Email</span>
                    <span className="font-semibold text-slate-800">{selectedFaculty.email || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl">
                    <span className="text-slate-400">Phone number</span>
                    <span className="font-semibold text-slate-800">{selectedFaculty.phone_number}</span>
                  </div>
                </div>
              </div>

              {/* Academic Responsibilities */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Academic responsibilities</h5>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-400">Assigned subjects</span>
                    <span className="font-bold text-slate-800">{selectedFaculty.assigned_subjects_count} subjects</span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-400">Assigned classes</span>
                    <span className="font-bold text-slate-800">{selectedFaculty.assigned_classes_count} classes</span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-400">Professional information</span>
                    <span className="font-semibold text-slate-700">{selectedFaculty.qualification || 'PhD, MCA, BSc'}</span>
                  </div>
                </div>
              </div>

              {/* Documents List */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Documents</h5>
                <div className="space-y-2">
                  {(selectedFaculty.documents || []).map((doc, idx) => (
                    <div key={`doc-${idx}`} className="flex items-center justify-between p-3 bg-slate-50/70 border border-slate-100 rounded-2xl text-xs">
                      <div className="flex items-center gap-2.5">
                        <FileText className="w-4 h-4 text-teal-700" />
                        <span className="font-bold text-slate-800">{doc.title}</span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {doc.status} · {doc.date}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right 4 Columns: Professional Information Cards (Matching Image 2) */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Professional information</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">Qualification, specialization, and academic background.</p>
                </div>

                <div className="space-y-3 text-xs divide-y divide-slate-100">
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Qualification</span>
                    <span className="font-bold text-slate-900">{selectedFaculty.qualification || 'PhD Computer Science'}</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Specialization</span>
                    <span className="font-bold text-slate-900">{selectedFaculty.specialization || 'Data Science'}</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Teaching experience</span>
                    <span className="font-bold text-slate-900">12 years</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between">
                    <span className="text-slate-400">Research publications</span>
                    <span className="font-bold text-slate-900">18 papers</span>
                  </div>
                </div>

                {/* Assigned Subjects Card */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Assigned subjects</p>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    {selectedFaculty.assigned_subjects?.length > 0 
                      ? selectedFaculty.assigned_subjects.map(s => s.name).join(', ')
                      : 'Data Structures, Computer Networks, Research Methodology'
                    }
                  </p>
                </div>

                {/* Assigned Classes Card */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Assigned classes</p>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    {selectedFaculty.assigned_classes?.length > 0 
                      ? selectedFaculty.assigned_classes.map(c => c.class_name).join(', ')
                      : 'BCA Sem 3, BCA Sem 5'
                    }
                  </p>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT PROFILE MODAL                                                       */}
      {/* ========================================================================= */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl animate-scaleIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900">Edit Faculty Profile</h3>
                <p className="text-xs text-slate-400 mt-0.5">Update personal and qualification records.</p>
              </div>
              <button 
                type="button" 
                onClick={() => setShowEditModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"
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
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm(prev => ({ ...prev, email: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Qualification</label>
                <input
                  type="text"
                  placeholder="e.g. PhD Computer Science, MCA"
                  value={editForm.qualification}
                  onChange={(e) => setEditForm(prev => ({ ...prev, qualification: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Specialization</label>
                <input
                  type="text"
                  placeholder="e.g. Artificial Intelligence, Data Science"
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
                  Save Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}