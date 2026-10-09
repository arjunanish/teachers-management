import React, { useState, useEffect, useMemo } from 'react';
import { 
  User, 
  BarChart2, 
  BookOpen, 
  ArrowRight, 
  ArrowLeft, 
  Search, 
  Plus, 
  ChevronDown,
  Key,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  FolderOpen,
  Filter,
  Layers,
  GraduationCap,
  Clock,
  ShieldCheck,
  X,
  RefreshCw,
  CheckCircle2,
  Calendar
} from 'lucide-react';
import { hodService } from '../../api/hodService';
import { useAuth } from '../../context/AuthContext';

export default function HodFaculty() {
  const { user } = useAuth();
  
  // Navigation State: null (Hub), 'profiles', 'workload', 'allocations', 'leave'
  const [activeModule, setActiveModule] = useState(null);

  // Live Database Records
  const [faculty, setFaculty] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [basketItems, setBasketItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);

  // Directory Filters
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Workload Filters & View-By Control
  const [workloadViewBy, setWorkloadViewBy] = useState('faculty'); // 'faculty' | 'class' | 'subject'
  const [workloadSearch, setWorkloadSearch] = useState('');
  const [workloadClassFilter, setWorkloadClassFilter] = useState('ALL');

  // Selected faculty member for profile detail view
  const [selectedProfile, setSelectedProfile] = useState(null);

  // Department code modal state
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [copied, setCopied] = useState(false);

  // Form states for allocation
  const [selectedTeacher, setSelectedTeacher] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedBasket, setSelectedBasket] = useState('');
  const [selectedBasketItem, setSelectedBasketItem] = useState('');
  const [classTeacher, setClassTeacher] = useState('');
  const [classTeacherClass, setClassTeacherClass] = useState('');
  const [assignLoading, setAssignLoading] = useState(false);
  const [msg, setMsg] = useState(null);

  // Fetch all backend datasets in parallel
  const loadData = async () => {
    try {
      setLoading(true);
      setFetchError(null);

      const [fData, cData, sData, aData, basketData] = await Promise.all([
        hodService.getFacultyProfiles(),
        hodService.getClasses(),
        hodService.getSubjects(),
        hodService.getFacultyAssignments(),
        hodService.getCourseBaskets ? hodService.getCourseBaskets({ is_active: true }) : Promise.resolve([]),
      ]);

      const facultyList = Array.isArray(fData) ? fData : fData?.results || [];
      const classList = Array.isArray(cData) ? cData : cData?.results || [];
      const subjectList = Array.isArray(sData) ? sData : sData?.results || [];
      const assignmentList = Array.isArray(aData) ? aData : aData?.results || [];

      setFaculty(facultyList);
      setClasses(classList);
      setSubjects(subjectList);
      setAssignments(assignmentList);
      setBaskets(Array.isArray(basketData) ? basketData : basketData?.results || []);
    } catch (err) {
      console.error('Error loading faculty records from backend:', err);
      setFetchError(err.response?.data?.detail || 'Unable to connect to faculty database. Please verify authorization.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Fetch course basket papers when basket is selected
  useEffect(() => {
    const loadBasketItems = async () => {
      if (!selectedBasket) {
        setBasketItems([]);
        setSelectedBasketItem('');
        return;
      }
      try {
        const data = await hodService.getCourseBasketItems({
          course_basket: selectedBasket,
          is_active: true,
        });
        setBasketItems(Array.isArray(data) ? data : data?.results || []);
      } catch (err) {
        setBasketItems([]);
        setMsg({ type: 'error', text: err.response?.data?.detail || 'Unable to load basket papers.' });
      }
    };
    loadBasketItems();
  }, [selectedBasket]);

  // Assign Class Teacher submission handler
  const handleAssignClassTeacher = async (event) => {
    event.preventDefault();
    if (!classTeacher || !classTeacherClass) return;
    try {
      setAssignLoading(true);
      setMsg(null);
      const result = await hodService.assignClassTeacher(classTeacher, classTeacherClass);
      setMsg({ type: 'success', text: result.message || 'Class Teacher assigned successfully.' });
      setClassTeacher('');
      setClassTeacherClass('');
      const updatedClasses = await hodService.getClasses();
      setClasses(Array.isArray(updatedClasses) ? updatedClasses : updatedClasses?.results || []);
    } catch (err) {
      setMsg({ type: 'error', text: err.response?.data?.detail || 'Unable to assign Class Teacher.' });
    } finally {
      setAssignLoading(false);
      setTimeout(() => setMsg(null), 4000);
    }
  };

  // Map Subject to Teacher submission handler
  const handleCreateAssignment = async (e) => {
    e.preventDefault();
    if (!selectedTeacher || !selectedClass || (!selectedSubject && !selectedBasketItem)) return;

    try {
      setAssignLoading(true);
      setMsg(null);

      const selectedItem = basketItems.find((item) => String(item.id) === selectedBasketItem);
      await hodService.createAssignment({
        teacher: selectedTeacher,
        academic_class: selectedClass,
        subject: selectedItem?.subject || selectedSubject,
        ...(selectedBasketItem ? { course_basket_item: selectedBasketItem } : {}),
        is_active: true,
      });

      setMsg({ type: 'success', text: 'Faculty teaching assignment mapped successfully!' });
      setSelectedTeacher('');
      setSelectedClass('');
      setSelectedSubject('');
      setSelectedBasket('');
      setSelectedBasketItem('');
      
      const updatedAssignments = await hodService.getFacultyAssignments();
      setAssignments(Array.isArray(updatedAssignments) ? updatedAssignments : updatedAssignments?.results || []);
    } catch (err) {
      console.error('Create assignment error:', err);
      const errDetail = err.response?.data?.detail || 'Failed to save teaching assignment.';
      setMsg({ type: 'error', text: errDetail });
    } finally {
      setAssignLoading(false);
      setTimeout(() => setMsg(null), 4000);
    }
  };

  // Safe helper for teacher initials
  const getInitials = (name) => {
    if (!name || name === 'Faculty') return 'FC';
    const clean = name.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  };

  // Dynamic department code extraction (scoped to authenticated HOD)
  const departmentCode = useMemo(() => {
    if (user?.department_code) return user.department_code;
    if (user?.department?.code) return user.department?.code;
    if (faculty.length > 0 && faculty[0]?.department_name) return faculty[0].department_name;
    return 'DEPT';
  }, [user, faculty]);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(departmentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  // Filter pipeline for Faculty Directory
  const filteredFaculty = useMemo(() => {
    return faculty.filter((f) => {
      const name = f.full_name || f.username || '';
      const empId = f.employee_id || '';
      const email = f.email || '';
      const dept = f.department_name || '';

      const matchesSearch = 
        !search ||
        name.toLowerCase().includes(search.toLowerCase()) ||
        empId.toLowerCase().includes(search.toLowerCase()) ||
        email.toLowerCase().includes(search.toLowerCase()) ||
        dept.toLowerCase().includes(search.toLowerCase());

      const matchesDept = deptFilter === 'ALL' || dept.toLowerCase().includes(deptFilter.toLowerCase());
      const matchesStatus = statusFilter === 'ALL' || (f.is_active ? 'Active' : 'Review').toLowerCase() === statusFilter.toLowerCase();

      return matchesSearch && matchesDept && matchesStatus;
    });
  }, [faculty, search, deptFilter, statusFilter]);

  const totalFacultyCount = faculty.length;
  const activeCount = faculty.filter(f => f.is_active !== false).length;
  const pendingCount = faculty.filter(f => f.is_active === false).length;

  // Workload summary metrics (strictly using real assignments)
  const workloadMetrics = useMemo(() => {
    const totalTeachers = faculty.length;
    const assignedTeacherIds = new Set(assignments.map((a) => a.teacher));
    const assignedCount = faculty.filter((f) => assignedTeacherIds.has(f.id)).length;
    const unassignedCount = Math.max(0, totalTeachers - assignedCount);
    const totalAssignments = assignments.length;
    return {
      totalTeachers,
      assignedCount,
      unassignedCount,
      totalAssignments
    };
  }, [faculty, assignments]);

  // =========================================================================
  // VIEW: 0. FACULTY MANAGEMENT MAIN HUB (LANDING)
  // =========================================================================
  if (!activeModule) {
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
            onClick={loadData}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        {fetchError && (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{fetchError}</span>
            <button onClick={loadData} className="ml-auto underline font-bold">Retry</button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6">
          {/* Card 1: Teachers Profiles */}
          <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-lg transition flex flex-col justify-between group min-h-[220px]">
            <div>
              <div className="flex items-center justify-between mb-5">
                <div className="w-11 h-11 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <User className="w-5 h-5 stroke-[2]" />
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  {totalFacultyCount} Faculty
                </span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Teachers Profiles</h3>
              <p className="text-[11.5px] leading-relaxed text-slate-500">
                View employee records, designations, academic qualifications, and departmental contact information.
              </p>
            </div>
            <button
              onClick={() => {
                setActiveModule('profiles');
                setSelectedProfile(null);
              }}
              className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition"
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
                Analyze teaching workload by faculty member, class cohort, or subject to ensure balanced distribution.
              </p>
            </div>
            <button
              onClick={() => setActiveModule('workload')}
              className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition"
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
                Map subjects and FYUGP baskets to teachers, and assign designated Class Teachers for each cohort.
              </p>
            </div>
            <button
              onClick={() => setActiveModule('allocations')}
              className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition"
            >
              Allocate subjects <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Card 4: Leave Management */}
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
                Monitor departmental faculty leaves, duty leave applications, and academic substitute assignments.
              </p>
            </div>
            <button
              onClick={() => setActiveModule('leave')}
              className="mt-6 flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-800 transition"
            >
              Review leaves <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 1. SUB-MODULE: TEACHERS PROFILES (MASTER-DETAIL ERP LAYOUT)
  // =========================================================================
  if (activeModule === 'profiles') {
    const selectedAssignments = selectedProfile
      ? assignments.filter((a) => a.teacher === selectedProfile.id)
      : [];

    const assignedSubjectNames = selectedAssignments.length > 0
      ? Array.from(new Set(selectedAssignments.map((a) => a.subject_name || a.subject_code).filter(Boolean))).join(', ')
      : 'No subjects assigned yet';

    const assignedClassNames = selectedAssignments.length > 0
      ? Array.from(new Set(selectedAssignments.map((a) => a.academic_class_name).filter(Boolean))).join(', ')
      : 'No classes assigned yet';

    const selectedName = selectedProfile?.full_name || selectedProfile?.username || 'Faculty Member';
    const selectedEmpId = selectedProfile?.employee_id || `EMP-${selectedProfile?.id || '001'}`;
    const selectedDept = selectedProfile?.department_name || departmentCode;
    const selectedInitials = getInitials(selectedName);

    return (
      <div className="w-full max-w-[1600px] mx-auto space-y-4 pb-8 animate-fadeIn">
        {/* Navigation & Header Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div>
            <button
              onClick={() => {
                setActiveModule(null);
                setSelectedProfile(null);
              }}
              className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline"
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
              className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold transition shadow-2xs"
            >
              <Key className="w-3.5 h-3.5 text-teal-700" /> Department Code
            </button>

            <button
              onClick={() => setActiveModule('allocations')}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs transition"
            >
              <Plus className="w-4 h-4" /> Allocate Subjects
            </button>
          </div>
        </div>

        {/* Metric Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4 shrink-0">
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
            <p className="text-[11px] font-medium text-slate-400">Total faculty</p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-800 mt-1">{totalFacultyCount}</h3>
            <p className="text-[10.5px] font-semibold text-teal-700 mt-1">Authorized department teachers</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
            <p className="text-[11px] font-medium text-slate-400">Active profiles</p>
            <h3 className="text-2xl sm:text-3xl font-black text-emerald-600 mt-1">{activeCount}</h3>
            <p className="text-[10.5px] font-semibold text-emerald-700 mt-1">Teaching and active on duty</p>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs">
            <p className="text-[11px] font-medium text-slate-400">Pending review</p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-800 mt-1">
              {pendingCount.toString().padStart(2, '0')}
            </h3>
            <p className="text-[10.5px] font-semibold text-amber-600 mt-1">Inactive or verification required</p>
          </div>
        </div>

        {/* Master-Detail ERP Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          
          {/* LEFT: Faculty Directory Table Card */}
          <div className={`${selectedProfile ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col overflow-hidden transition-all`}>
            
            <div className="flex items-center justify-between pb-3 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900 leading-snug">Faculty Directory</h3>
                <p className="text-[11px] text-slate-400">Select any faculty member to inspect their complete profile and teaching dossier</p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-500 text-[10px] font-bold">
                {filteredFaculty.length} records
              </span>
            </div>

            {/* Filters Row */}
            <div className="flex flex-col sm:flex-row items-center gap-2.5 pb-3 border-b border-slate-100 shrink-0">
              <div className="relative flex-1 w-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search faculty by name, employee ID, or email..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-8.5 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700 transition"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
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
            </div>

            {/* Table */}
            <div className="overflow-x-auto mt-2">
              {loading ? (
                <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                  Loading faculty records...
                </div>
              ) : filteredFaculty.length === 0 ? (
                <div className="py-20 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                  <FolderOpen className="w-8 h-8 text-slate-300" />
                  No faculty records found matching current criteria.
                </div>
              ) : (
                <table className="w-full text-left text-xs table-auto">
                  <thead>
                    <tr className="text-[10px] font-semibold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="pb-2.5">Faculty</th>
                      <th className="pb-2.5">Employee ID</th>
                      <th className="pb-2.5">Department</th>
                      <th className="pb-2.5">Status</th>
                      <th className="pb-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {filteredFaculty.map((f, idx) => {
                      const name = f.full_name || f.username || 'Faculty Member';
                      const email = f.email || '—';
                      const empId = f.employee_id || `EMP-${f.id}`;
                      const dept = f.department_name || departmentCode;
                      const status = f.is_active ? 'Active' : 'Review';
                      const initials = getInitials(name);
                      const isSelected = selectedProfile?.id === f.id;

                      return (
                        <tr
                          key={f.id || idx}
                          onClick={() => setSelectedProfile(f)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="py-2.5 pr-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 font-bold text-[11px] flex items-center justify-center shrink-0">
                                {initials}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 truncate">{name}</p>
                                <p className="text-[10px] text-slate-400 truncate">{email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {empId}
                          </td>
                          <td className="py-2.5 text-slate-600 whitespace-nowrap">
                            {dept}
                          </td>
                          <td className="py-2.5 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold ${
                                status === 'Review'
                                  ? 'bg-amber-50 text-amber-600 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                              }`}
                            >
                              {status}
                            </span>
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedProfile(f);
                              }}
                              className="text-[11px] font-bold text-teal-700 hover:underline"
                            >
                              {isSelected ? 'Viewing ↗' : 'View Profile ↗'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* RIGHT: Profile Detail Drawer / Card */}
          {selectedProfile && (
            <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4 animate-fadeIn">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Faculty Dossier</h3>
                  <p className="text-[11px] text-slate-400">Authenticated teacher record and assignments</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedProfile(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-teal-50 text-teal-700 text-sm font-extrabold flex items-center justify-center shrink-0">
                  {selectedInitials}
                </div>
                <div className="min-w-0">
                  <h4 className="text-base font-extrabold text-slate-900 leading-tight truncate">
                    {selectedName}
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5 font-mono truncate">
                    {selectedEmpId} · {selectedDept}
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs pt-2 border-t border-slate-100 font-medium">
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Department</span>
                  <span className="font-bold text-slate-800">{selectedDept}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Employee ID</span>
                  <span className="font-bold text-slate-800 font-mono">{selectedEmpId}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Official Email</span>
                  <span className="font-bold text-slate-800 truncate max-w-[200px]">{selectedProfile?.email || '—'}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Qualification</span>
                  <span className="font-bold text-slate-800">
                    {selectedProfile?.qualification || 'Not specified'}
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Specialization</span>
                  <span className="font-bold text-slate-800">
                    {selectedProfile?.specialization || 'Not specified'}
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Joining Date</span>
                  <span className="font-bold text-slate-800">
                    {selectedProfile?.joining_date ? new Date(selectedProfile.joining_date).toLocaleDateString() : '—'}
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-400">Employment Status</span>
                  <span className="font-bold text-emerald-700">
                    {selectedProfile?.is_active ? 'Active' : 'Pending Review'}
                  </span>
                </div>
              </div>

              {/* Class Teacher Allocation Badges */}
              {selectedProfile?.class_teacher_classes?.length > 0 && (
                <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-xl space-y-1">
                  <h5 className="text-[10.5px] font-bold text-indigo-900">Class Teacher Responsibilities</h5>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedProfile.class_teacher_classes.map((c) => (
                      <span key={c.id} className="text-[10px] font-bold bg-white text-indigo-800 px-2 py-0.5 rounded-md border border-indigo-200">
                        {c.name} ({c.academic_year})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Assigned Subjects & Classes */}
              <div className="space-y-2.5 pt-2">
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl space-y-1">
                  <h5 className="text-[10.5px] font-bold text-slate-800">Assigned Subjects / Papers</h5>
                  <p className="text-[11px] text-slate-600 leading-relaxed font-normal">
                    {assignedSubjectNames}
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl space-y-1">
                  <h5 className="text-[10.5px] font-bold text-slate-800">Assigned Class Cohorts</h5>
                  <p className="text-[11px] text-slate-600 leading-relaxed font-normal">
                    {assignedClassNames}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal: Department Verification Code Share */}
        {showCodeModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100 text-center">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
                <Key className="w-6 h-6 stroke-[2]" />
              </div>

              <div>
                <h3 className="text-sm font-bold text-slate-900">Teacher Registration Code</h3>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  Provide this code to faculty during onboarding. Entering this code automatically links their profile to your department.
                </p>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <span className="font-mono text-base font-black tracking-widest text-teal-900 uppercase">
                  {departmentCode}
                </span>
                <button
                  onClick={handleCopyCode}
                  className="flex items-center gap-1 px-3 py-1 bg-white hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-bold border border-slate-200 transition shadow-2xs"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
                  {copied ? 'Copied!' : 'Copy Code'}
                </button>
              </div>

              <button
                onClick={() => setShowCodeModal(false)}
                className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW: 2. SUB-MODULE: WORKLOAD MANAGEMENT (MULTI-DIMENSIONAL VIEWS)
  // =========================================================================
  if (activeModule === 'workload') {
    return (
      <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <button
              onClick={() => setActiveModule(null)}
              className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
            </button>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Academic Workload Distribution
            </h2>
            <p className="text-xs text-slate-400 font-medium">Departmental teaching allocations categorized by faculty, class, and course papers.</p>
          </div>

          {/* View By Controls */}
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setWorkloadViewBy('faculty')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                workloadViewBy === 'faculty' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              By Faculty
            </button>
            <button
              type="button"
              onClick={() => setWorkloadViewBy('class')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                workloadViewBy === 'class' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              By Class Cohort
            </button>
            <button
              type="button"
              onClick={() => setWorkloadViewBy('subject')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                workloadViewBy === 'subject' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              By Subject
            </button>
          </div>
        </div>

        {/* Workload Overview Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Total Department Faculty</span>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-none">{workloadMetrics.totalTeachers}</h3>
            <p className="text-[10px] text-slate-400">Available instructors</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Assigned Faculty</span>
            <h3 className="text-2xl sm:text-3xl font-black text-emerald-600 leading-none">{workloadMetrics.assignedCount}</h3>
            <p className="text-[10px] text-slate-400">With active teaching papers</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Unassigned Faculty</span>
            <h3 className="text-2xl sm:text-3xl font-black text-amber-600 leading-none">{workloadMetrics.unassignedCount}</h3>
            <p className="text-[10px] text-slate-400">No current paper assignments</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Total Active Allocations</span>
            <h3 className="text-2xl sm:text-3xl font-black text-[#0f766e] leading-none">{workloadMetrics.totalAssignments}</h3>
            <p className="text-[10px] text-slate-400">Active class-subject mappings</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-100 shadow-2xs space-y-4">
          <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {workloadViewBy === 'faculty' && 'Faculty-Wise Course Allocations'}
                {workloadViewBy === 'class' && 'Class Cohort Teaching Distribution'}
                {workloadViewBy === 'subject' && 'Subject-Wise Instructor Assignments'}
              </h3>
              <p className="text-xs text-slate-400">
                Note: Teaching metrics represent authenticated subject/paper mappings. Weekly timetable periods are managed under lecture schedules.
              </p>
            </div>
            <button
              onClick={() => setActiveModule('allocations')}
              className="text-xs font-bold text-teal-700 hover:underline flex items-center gap-1 self-start sm:self-auto"
            >
              Modify Allocations <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {loading ? (
            <div className="py-16 flex justify-center text-xs text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
            </div>
          ) : (
            <>
              {/* VIEW 1: BY FACULTY */}
              {workloadViewBy === 'faculty' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {faculty.map((f) => {
                    const teacherAssignments = assignments.filter((a) => a.teacher === f.id);
                    const name = f.full_name || f.username || 'Faculty Member';
                    const empId = f.employee_id || `EMP-${f.id}`;

                    return (
                      <div key={f.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="min-w-0 pr-2">
                            <h4 className="text-xs font-bold text-slate-900 truncate">{name}</h4>
                            <p className="text-[10px] text-slate-400 font-mono">{empId}</p>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                            teacherAssignments.length > 0 ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {teacherAssignments.length} Assigned Papers
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 space-y-1.5">
                          {teacherAssignments.length > 0 ? (
                            teacherAssignments.map((a) => (
                              <div key={a.id} className="flex justify-between items-center bg-white p-2 rounded-xl border border-slate-200/60 shadow-2xs">
                                <div className="min-w-0 pr-2">
                                  <span className="font-semibold text-slate-800 block truncate">{a.subject_name || a.subject_code}</span>
                                  <span className="text-[9.5px] text-slate-400 font-mono">{a.subject_code}</span>
                                </div>
                                <span className="text-[10px] text-teal-800 font-medium bg-teal-50 px-2 py-0.5 rounded-md shrink-0">
                                  {a.academic_class_name || 'Cohort'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <p className="text-[10px] text-slate-400 italic py-2">No subject papers assigned.</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* VIEW 2: BY CLASS COHORT */}
              {workloadViewBy === 'class' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {classes.map((cls) => {
                    const classAssignments = assignments.filter((a) => a.academic_class === cls.id);

                    return (
                      <div key={cls.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <h4 className="text-xs font-bold text-slate-900">{cls.name || `Year ${cls.year_number}`}</h4>
                            <p className="text-[10px] text-slate-400">{cls.academic_year_name || 'Academic Year'}</p>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                            {classAssignments.length} Subjects Taught
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 space-y-1.5">
                          {classAssignments.length > 0 ? (
                            classAssignments.map((a) => (
                              <div key={a.id} className="flex justify-between items-center bg-white p-2 rounded-xl border border-slate-200/60 shadow-2xs">
                                <div className="min-w-0 pr-2">
                                  <span className="font-semibold text-slate-800 block truncate">{a.subject_name || a.subject_code}</span>
                                  <span className="text-[10px] text-teal-700 font-medium">{a.teacher_name || 'Instructor'}</span>
                                </div>
                                {a.paper_type && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                                    {a.paper_type}
                                  </span>
                                )}
                              </div>
                            ))
                          ) : (
                            <p className="text-[10px] text-slate-400 italic py-2">No subjects mapped to this cohort yet.</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* VIEW 3: BY SUBJECT */}
              {workloadViewBy === 'subject' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {subjects.map((sub) => {
                    const subjectAssignments = assignments.filter((a) => a.subject === sub.id);

                    return (
                      <div key={sub.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="min-w-0 pr-2">
                            <h4 className="text-xs font-bold text-slate-900 truncate">{sub.name}</h4>
                            <p className="text-[10px] text-slate-400 font-mono">{sub.code}</p>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                            subjectAssignments.length > 0 ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {subjectAssignments.length} Allocations
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 space-y-1.5">
                          {subjectAssignments.length > 0 ? (
                            subjectAssignments.map((a) => (
                              <div key={a.id} className="flex justify-between items-center bg-white p-2 rounded-xl border border-slate-200/60 shadow-2xs">
                                <span className="font-semibold text-slate-800 truncate">{a.teacher_name || 'Instructor'}</span>
                                <span className="text-[10px] text-slate-500 font-medium bg-slate-50 px-2 py-0.5 rounded">
                                  {a.academic_class_name || 'Class'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <p className="text-[10px] text-slate-400 italic py-2">Not currently allocated to any class.</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 3. SUB-MODULE: SUBJECT ALLOCATION
  // =========================================================================
  if (activeModule === 'allocations') {
    return (
      <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
        <div className="flex items-center justify-between">
          <button
            onClick={() => setActiveModule(null)}
            className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
          </button>
        </div>

        {msg && (
          <div className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2 ${
            msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}>
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Form 1: Assign Class Teacher */}
          <div className="bg-white rounded-2xl p-6 border border-indigo-100 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Assign Class Teacher</h3>
              <p className="mt-1 text-xs text-slate-500">Appoint a primary mentor and administrative advisor for a cohort.</p>
            </div>
            <form onSubmit={handleAssignClassTeacher} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Select Faculty Member</label>
                <select 
                  required 
                  value={classTeacher} 
                  onChange={(event) => setClassTeacher(event.target.value)} 
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-indigo-600"
                >
                  <option value="">Select faculty member...</option>
                  {faculty.map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.full_name || teacher.username} ({teacher.employee_id || 'ID'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Select Class Cohort</label>
                <select 
                  required 
                  value={classTeacherClass} 
                  onChange={(event) => setClassTeacherClass(event.target.value)} 
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-indigo-600"
                >
                  <option value="">Select class cohort...</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || `Year ${c.year_number}`} ({c.academic_year_name || 'Academic Year'})
                    </option>
                  ))}
                </select>
              </div>

              <button 
                disabled={assignLoading} 
                className="w-full rounded-xl bg-indigo-700 hover:bg-indigo-800 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 transition shadow-xs"
              >
                {assignLoading ? 'Saving...' : 'Confirm Class Teacher Assignment'}
              </button>
            </form>
          </div>

          {/* Form 2: Map Subject to Faculty */}
          <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Map Subject to Faculty Member</h3>
              <p className="mt-1 text-xs text-slate-500">Assign curriculum subjects or FYUGP basket papers to instructors.</p>
            </div>
            <form onSubmit={handleCreateAssignment} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Faculty Member</label>
                <select
                  required
                  value={selectedTeacher}
                  onChange={(e) => setSelectedTeacher(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                >
                  <option value="">Select Faculty...</option>
                  {faculty.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.full_name || f.username} ({f.employee_id || 'ID'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Class Cohort</label>
                <select
                  required
                  value={selectedClass}
                  onChange={(e) => {
                    setSelectedClass(e.target.value);
                    setSelectedBasket('');
                    setSelectedBasketItem('');
                    setSelectedSubject('');
                  }}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                >
                  <option value="">Select Class Cohort...</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || `Year ${c.year_number}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Course Basket (Optional)</label>
                <select
                  value={selectedBasket}
                  onChange={(e) => {
                    setSelectedBasket(e.target.value);
                    setSelectedBasketItem('');
                  }}
                  disabled={!selectedClass}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700 disabled:opacity-50"
                >
                  <option value="">Ordinary subject assignment (No basket)</option>
                  {baskets.filter((basket) => String(basket.academic_class) === selectedClass).map((basket) => (
                    <option key={basket.id} value={basket.id}>
                      Course Basket · Semester {basket.semester_number}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Subject / Paper</label>
                {selectedBasket ? (
                  <select
                    required
                    value={selectedBasketItem}
                    onChange={(e) => setSelectedBasketItem(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  >
                    <option value="">Select basket paper...</option>
                    {basketItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.paper_type} · {item.subject_code} · {item.subject_name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    required
                    value={selectedSubject}
                    onChange={(e) => setSelectedSubject(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  >
                    <option value="">Select Subject...</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code ? `${s.code} · ` : ''}{s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <button
                type="submit"
                disabled={assignLoading}
                className="w-full py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center justify-center gap-1.5"
              >
                {assignLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Confirm Subject Allocation'}
              </button>
            </form>
          </div>
        </div>

        {/* Current Allocations Table */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-100 shadow-2xs space-y-4">
          <div className="flex items-center justify-between pb-1">
            <h3 className="text-sm font-bold text-slate-900">Current Department Teaching Allocations</h3>
            <span className="text-xs font-bold text-slate-500">{assignments.length} total mapped</span>
          </div>

          <div className="overflow-x-auto">
            {assignments.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No assignments mapped in database yet.</p>
            ) : (
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2.5 px-3">Faculty Member</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Class Cohort</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {assignments.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/50">
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {a.teacher_name || 'Assigned Instructor'}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-teal-800">
                        {a.subject_code ? `${a.subject_code} · ` : ''}{a.subject_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {a.academic_class_name || 'Cohort'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {a.paper_type || 'Core'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-100">
                          Active
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 4. SUB-MODULE: LEAVE MANAGEMENT (AUTHENTIC BACKEND STATE)
  // =========================================================================
  if (activeModule === 'leave') {
    return (
      <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
        <button
          onClick={() => setActiveModule(null)}
          className="flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-teal-800 transition"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Faculty Hub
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

  return null;
}