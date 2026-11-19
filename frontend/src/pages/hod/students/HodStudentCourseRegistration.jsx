import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ArrowLeft, 
  Search, 
  Download, 
  ArrowUpRight, 
  Check, 
  AlertCircle, 
  Loader2, 
  Calendar,
  Layers,
  BookOpen,
  Filter,
  ArrowUpDown,
  History,
  GraduationCap
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';

export default function HodStudentCourseRegistration() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration', active: true },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' }
  ];

  // Master Academic Datasets from Backend API
  const [classes, setClasses] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [batchesList, setBatchesList] = useState([]);

  // Selected Cohort Filters
  const [selectedBatch, setSelectedBatch] = useState(
    location.state?.batch || 
    location.state?.student?.batch_name || 
    location.state?.student?.academic_year_name || 
    ''
  );
  const [selectedYear, setSelectedYear] = useState(() => {
    const sem = location.state?.semester || location.state?.student?.current_semester || location.state?.student?.semester;
    if (sem) {
      const yr = Math.ceil(Number(sem) / 2);
      return String(yr || 1);
    }
    return '1';
  });
  const [selectedSemester, setSelectedSemester] = useState(() => {
    const sem = location.state?.semester || location.state?.student?.current_semester || location.state?.student?.semester;
    return sem ? String(sem) : '1';
  });

  // Student State & Live Data
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(location.state?.student || null);
  const [registrationConfigData, setRegistrationConfigData] = useState(null);
  const [papersLoading, setPapersLoading] = useState(false);

  // UI State: Search, Filter, Sort & Pagination
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('ROLL_ASC'); // 'ROLL_ASC' | 'NAME_ASC' | 'STATUS'
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const deptCode = user?.department_code || user?.department?.code || 'BCA';

  // 1. Fetch Academic Batches, Classes & College Baskets dynamically from API
  useEffect(() => {
    let isMounted = true;
    const fetchContext = async () => {
      try {
        setLoading(true);
        const [basketRes, classRes, structureRes] = await Promise.all([
          hodService.getCourseBaskets().catch(() => []),
          hodService.getClasses().catch(() => []),
          typeof hodService.getSavedStructure === 'function' 
            ? hodService.getSavedStructure().catch(() => null) 
            : Promise.resolve(null)
        ]);

        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];

        if (isMounted) {
          setBaskets(rawBaskets);
          setClasses(rawClasses);

          // Extract unique admission batches from savedStructure or class datasets
          const structBatches = structureRes?.admission_batches || [];
          const classBatches = rawClasses.map(c => c.academic_year_name || c.academic_year?.name).filter(Boolean);
          const allBatches = Array.from(new Set([...structBatches, ...classBatches]));

          const finalBatches = allBatches.length > 0 ? allBatches : ['2024-2027', '2025-2028', '2026-2029'];
          setBatchesList(finalBatches);

          if (!selectedBatch && finalBatches.length > 0) {
            setSelectedBatch(finalBatches[0]);
          }
        }
      } catch (err) {
        console.error('Failed to load academic batches and context:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchContext();
    return () => { isMounted = false; };
  }, []);

  // Filter Academic Classes matching the selected batch
  const matchingClassesForBatch = useMemo(() => {
    if (!selectedBatch) return classes;
    return classes.filter(c => {
      const bName = c.academic_year_name || c.academic_year?.name;
      return !bName || bName === selectedBatch;
    });
  }, [classes, selectedBatch]);

  // Find the exact AcademicClass matching Batch & Year
  const currentAcademicClass = useMemo(() => {
    const yrNum = parseInt(selectedYear, 10);
    return matchingClassesForBatch.find(c => c.year_number === yrNum) || matchingClassesForBatch[0] || classes[0];
  }, [matchingClassesForBatch, selectedYear, classes]);

  // Dynamically compute semesters configured in College Basket for this cohort
  const dynamicAvailableSemesters = useMemo(() => {
    const yrNum = parseInt(selectedYear, 10) || 1;
    const defaultSems = [(yrNum * 2) - 1, yrNum * 2];

    if (!currentAcademicClass?.id) return defaultSems;

    const classBaskets = baskets.filter(b => 
      String(b.academic_class || b.academic_class_id) === String(currentAcademicClass.id)
    );

    const semsFromBaskets = Array.from(new Set(classBaskets.map(b => Number(b.semester_number))))
      .filter(Boolean)
      .sort((a, b) => a - b);

    return semsFromBaskets.length > 0 ? semsFromBaskets : defaultSems;
  }, [baskets, currentAcademicClass, selectedYear]);

  // Keep selected semester in sync whenever Year or Batch changes
  useEffect(() => {
    if (dynamicAvailableSemesters.length > 0 && !dynamicAvailableSemesters.includes(parseInt(selectedSemester, 10))) {
      setSelectedSemester(String(dynamicAvailableSemesters[0]));
    }
  }, [dynamicAvailableSemesters, selectedSemester]);

  // 2. Fetch Live Students for the resolved Academic Class
  const fetchStudents = useCallback(async () => {
    if (!currentAcademicClass?.id) return;
    try {
      setLoading(true);
      const res = await hodService.getStudentsByClass(currentAcademicClass.id);
      const list = Array.isArray(res) ? res : res?.results || res?.students || [];

      const mapped = list.map((s, index) => {
        const roll = s.roll_number || s.admission_number || s.studentId || String(index + 1).padStart(2, '0');
        const fullName = s.full_name || s.name || (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const isRegistered = s.course_registration_status === 'REGISTERED' || (Array.isArray(s.registered_package) && s.registered_package.length > 0);

        return {
          ...s,
          id: s.id || s.enrollment_id || s.student_id || index + 1,
          enrollment_id: s.enrollment_id || s.id,
          student_id: s.student_id || s.id,
          studentId: s.admission_number || roll,
          roll_number: roll,
          name: fullName,
          status: isRegistered ? 'Registered' : 'Pending',
          is_registered: isRegistered,
          registered_papers_count: s.registered_papers_count || 0
        };
      });

      setStudents(mapped);
      setCurrentPage(1);

      setSelectedStudent(prev => {
        if (!prev) return null;
        const matched = mapped.find(st => String(st.id) === String(prev.id) || st.studentId === prev.studentId);
        return matched || prev;
      });
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [currentAcademicClass?.id]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  // 3. Fetch Registered Papers for Selected Student from Backend API
  const selectedStudentId = selectedStudent?.student_id || selectedStudent?.id || selectedStudent?.studentId;
  const selectedEnrollmentId = selectedStudent?.enrollment_id;
  const selectedStudentIsRegistered = selectedStudent?.is_registered;

  const fetchStudentRegistrationDetails = useCallback(async () => {
    if (!selectedStudentId) {
      setRegistrationConfigData(null);
      return;
    }

    try {
      setPapersLoading(true);
      let data = null;

      if (typeof hodService.getRegistrationConfig === 'function') {
        data = await hodService.getRegistrationConfig({
          student_id: selectedStudentId,
          enrollment_id: selectedEnrollmentId,
          semester: selectedSemester,
          academic_class_id: currentAcademicClass?.id
        });
      }

      if (!data || !data.available_papers) {
        const basketData = await hodService.getCourseBasketByContext({
          academic_class_id: currentAcademicClass?.id,
          semester: selectedSemester
        });

        const subjects = basketData?.subjects || [];

        data = {
          available_papers: subjects.map((sub, idx) => ({
            item_id: String(sub.basket_item_id || sub.id || idx),
            code: sub.code || sub.subject_code,
            name: sub.name || sub.subject_name,
            credits: Number(sub.credits) || 4,
            paper_type: sub.paper_type || 'CORE',
            faculty_name: sub.teacher_name || sub.assigned_teacher_name || 'Faculty Assigned'
          })),
          already_registered_ids: selectedStudentIsRegistered ? subjects.map((s, idx) => String(s.basket_item_id || s.id || idx)) : [],
          required_count: subjects.length || 6
        };
      }

      setRegistrationConfigData(data);
    } catch (err) {
      console.error('Failed to load student registration details:', err);
      setRegistrationConfigData(null);
    } finally {
      setPapersLoading(false);
    }
  }, [selectedStudentId, selectedEnrollmentId, selectedStudentIsRegistered, selectedSemester, currentAcademicClass?.id]);

  useEffect(() => {
    fetchStudentRegistrationDetails();
  }, [fetchStudentRegistrationDetails]);

  // 4. Compute Real Display Papers (Strict status mapping)
  const registeredCoursesList = useMemo(() => {
    if (!registrationConfigData?.available_papers) return [];

    const regIds = new Set((registrationConfigData.already_registered_ids || []).map(String));

    return registrationConfigData.available_papers.map((p) => {
      const isRegistered = regIds.has(String(p.item_id));

      return {
        item_id: p.item_id,
        category: p.paper_type || 'Core',
        name: p.name,
        code: p.code,
        credits: p.credits || 4,
        status: isRegistered ? 'Registered' : 'Pending',
        is_registered: isRegistered,
        faculty: p.faculty_name || 'Faculty Assigned'
      };
    });
  }, [registrationConfigData]);

  // Derived Stats
  const stats = useMemo(() => {
    const totalPossibleCredits = registeredCoursesList.reduce((sum, p) => sum + p.credits, 0);
    const registeredOnly = registeredCoursesList.filter(p => p.is_registered);
    const registeredCredits = registeredOnly.reduce((sum, p) => sum + p.credits, 0);
    const registeredCount = registeredOnly.length;
    const requiredCount = registrationConfigData?.required_count || registeredCoursesList.length || 6;
    const isComplete = registeredCount >= requiredCount && requiredCount > 0;

    return {
      registeredCount,
      requiredCount,
      registeredCredits,
      totalPossibleCredits: totalPossibleCredits || 24,
      isComplete
    };
  }, [registeredCoursesList, registrationConfigData]);

  // 5. Search, Filter and Multi-Attribute Sorting
  const filteredStudents = useMemo(() => {
    let result = students.filter(s => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch = 
        !q || 
        s.name?.toLowerCase().includes(q) || 
        s.studentId?.toLowerCase().includes(q) || 
        s.roll_number?.toLowerCase().includes(q);

      const matchStatus = statusFilter === 'ALL' || s.status.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });

    // Sorting logic
    result.sort((a, b) => {
      if (sortBy === 'ROLL_ASC') {
        return String(a.roll_number).localeCompare(String(b.roll_number), undefined, { numeric: true });
      }
      if (sortBy === 'NAME_ASC') {
        return (a.name || '').localeCompare(b.name || '');
      }
      if (sortBy === 'STATUS') {
        return (a.status === 'Registered' ? -1 : 1) - (b.status === 'Registered' ? -1 : 1);
      }
      return 0;
    });

    return result;
  }, [students, searchQuery, statusFilter, sortBy]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 font-sans text-slate-800">
      
      {/* 1. Header Navigation */}
      <div className="flex items-center justify-between">
        {selectedStudent ? (
          <button 
            onClick={() => setSelectedStudent(null)} 
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students Roster
          </button>
        ) : (
          <button 
            onClick={() => navigate('/hod/students')} 
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students Directory
          </button>
        )}
      </div>

      {/* 2. Top Title Bar & Slip Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            ACADEMIC AUDIT & VERIFICATION
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Student Course Registrations
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Audit course enrollments, minor streams, and MDC choices across all admission batches.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button 
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Download Registration Slip
          </button>
        </div>
      </div>

      {/* 3. Sub-Navigation Tabs */}
      <div className="border-b border-slate-200/80 pt-1">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {SUB_NAV_TABS.map((tab) => {
            const isActive = tab.label === 'Course Registration';
            return (
              <button
                key={tab.label}
                onClick={() => {
                  if (tab.label !== 'Course Registration') navigate(tab.path);
                }}
                className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                  isActive
                    ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. DETAIL REGISTRATION VIEW (HOD VIEW-ONLY)                               */}
      {/* ========================================================================= */}
      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          
          {/* Student Profile Card with Batch & Semester Selectors */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-100 text-teal-900 font-black text-sm flex items-center justify-center shrink-0 border border-teal-200">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>

              <div>
                <h2 className="text-lg font-black text-slate-900 leading-snug">
                  {selectedStudent.name}
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  Admission No: <strong className="text-slate-700">{selectedStudent.studentId}</strong> · Roll: <strong className="text-slate-700">{selectedStudent.roll_number}</strong> · Batch: <strong className="text-slate-700">{selectedBatch}</strong> · Semester {selectedSemester}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-auto">
              <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                stats.isComplete 
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}>
                {stats.isComplete ? 'Registration Confirmed' : 'Registration Pending'}
              </span>

              {/* Dynamic Semester Selector */}
              <div className="flex items-center gap-1.5 bg-slate-50 p-1 rounded-xl border border-teal-300">
                <span className="text-[10px] font-bold text-teal-800 px-1">Sem:</span>
                <select
                  value={selectedSemester}
                  onChange={(e) => setSelectedSemester(e.target.value)}
                  className="bg-transparent text-xs font-bold text-[#0f766e] outline-none cursor-pointer pr-1"
                >
                  {dynamicAvailableSemesters.map(sNum => (
                    <option key={sNum} value={sNum}>
                      S{sNum}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 4 Summary Metric Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Registered courses</span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">
                {stats.registeredCount} / {stats.requiredCount}
              </h3>
              <p className="text-[10px] text-slate-400">
                {stats.isComplete ? 'All categories allocated' : 'Pending course allocation'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Semester credits</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">
                {stats.registeredCredits} / {stats.totalPossibleCredits}
              </h3>
              <p className="text-[10px] text-slate-400">Total earned credits</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Admission Batch</span>
              <h3 className="text-2xl font-black text-slate-800 leading-none truncate">
                {selectedBatch}
              </h3>
              <p className="text-[10px] text-slate-400">{selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : '3rd Year'} Cohort</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Curriculum Scheme</span>
              <h3 className="text-2xl font-black text-slate-700 leading-none">FYUGP</h3>
              <p className="text-[10px] text-slate-400">UGC Regulations</p>
            </div>
          </div>

          {/* Registered Courses Table */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Enrolled Course Package</h3>
                <p className="text-[11px] text-slate-400">
                  Semester {selectedSemester} · Verified curriculum subjects for {selectedStudent.name}
                </p>
              </div>

              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                stats.isComplete ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}>
                {stats.registeredCount} of {stats.requiredCount} courses active
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2.5 px-3">Category</th>
                    <th className="pb-2.5 px-3">Course / Code</th>
                    <th className="pb-2.5 px-3">Credits</th>
                    <th className="pb-2.5 px-3">Status</th>
                    <th className="pb-2.5 px-3">Assigned Faculty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {papersLoading ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading enrolled courses...
                      </td>
                    </tr>
                  ) : registeredCoursesList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No courses registered for Semester {selectedSemester}.
                      </td>
                    </tr>
                  ) : (
                    registeredCoursesList.map((paper, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-semibold text-slate-700">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                            {paper.category}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-800">{paper.name}</p>
                          <p className="font-mono text-[10.5px] text-slate-400 font-bold">{paper.code}</p>
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-semibold">
                          {paper.credits}
                        </td>
                        <td className="py-3 px-3">
                          <span className={`text-[11px] font-bold ${
                            paper.is_registered ? 'text-emerald-600' : 'text-amber-600'
                          }`}>
                            {paper.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          {paper.faculty}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="pt-3 border-t border-slate-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs font-bold text-slate-700 gap-2">
              <span>
                Total credits: <strong className="text-slate-900">{stats.registeredCredits} / {stats.totalPossibleCredits}</strong>
              </span>
              <span className={`text-[11px] ${stats.isComplete ? 'text-teal-800' : 'text-amber-700'}`}>
                {stats.isComplete ? 'Academic requirements fulfilled' : 'Registration pending with Class Teacher'}
              </span>
            </div>
          </div>

        </div>
      ) : (

        /* ========================================================================= */
        /* 5. STUDENTS ROSTER LIST VIEW (BATCH, YEAR & SEMESTER DRILL-DOWN)          */
        /* ========================================================================= */
        <div className="space-y-4">
          
          {/* Filter Bar with Batch, Year, Dynamic Semester and Sort */}
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center">
              
              {/* Search across Student Name, Admission No, or Roll No */}
              <div className="relative lg:col-span-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search name, admission no."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              {/* Admission Batch Selector (Dynamic from API) */}
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Admission Batch</label>
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={selectedBatch}
                    onChange={(e) => {
                      setSelectedBatch(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
                  >
                    {batchesList.map(b => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Year Selector */}
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Year of Study</label>
                <select
                  value={selectedYear}
                  onChange={(e) => {
                    setSelectedYear(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none cursor-pointer"
                >
                  <option value="1">1st Year</option>
                  <option value="2">2nd Year</option>
                  <option value="3">3rd Year</option>
                </select>
              </div>

              {/* Dynamic Semester Selector (Filters based on College Basket) */}
              <div>
                <label className="text-[10px] font-bold text-teal-700 uppercase tracking-wider block mb-0.5">Basket Semester</label>
                <select
                  value={selectedSemester}
                  onChange={(e) => {
                    setSelectedSemester(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-1.5 bg-teal-50/60 border border-teal-300 rounded-xl text-xs font-bold text-teal-800 outline-none cursor-pointer"
                >
                  {dynamicAvailableSemesters.map(sNum => (
                    <option key={sNum} value={sNum}>
                      Semester {sNum}
                    </option>
                  ))}
                </select>
              </div>

              {/* Sort By Filter */}
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Sort Records</label>
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select 
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    className="w-full bg-transparent text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                  >
                    <option value="ROLL_ASC">Sort by Roll No</option>
                    <option value="NAME_ASC">Sort by Name</option>
                    <option value="STATUS">Sort by Status</option>
                  </select>
                </div>
              </div>

            </div>

            {/* Quick Context Summary Bar */}
            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-500 gap-2">
              <span className="font-semibold text-slate-700 flex items-center gap-2">
                <span className="px-2 py-0.5 bg-slate-100 rounded text-[10px] font-mono text-slate-700">Batch: {selectedBatch}</span>
                <span>{selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : '3rd Year'}</span>
                <span>·</span>
                <span className="text-teal-800 font-bold">Semester {selectedSemester}</span>
              </span>
              <span>
                Matching Students: <strong>{filteredStudents.length}</strong>
              </span>
            </div>
          </div>

          {/* Students List Table */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3 w-16">Roll</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3">Admission No.</th>
                    <th className="pb-3 px-3">Batch</th>
                    <th className="pb-3 px-3">Registration Status</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading student records for {selectedBatch}...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        No students found for Batch {selectedBatch} ({selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : '3rd Year'}).
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s) => (
                      <tr 
                        key={s.studentId} 
                        onClick={() => setSelectedStudent(s)} 
                        className="hover:bg-slate-50/60 cursor-pointer transition"
                      >
                        <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700">
                          {s.roll_number}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">
                          {s.name}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-500 font-semibold">
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 text-slate-600 font-medium">
                          {selectedBatch}
                        </td>
                        <td className="py-3 px-3">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            s.is_registered 
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}>
                            {s.is_registered ? <Check className="w-3 h-3 text-emerald-600" /> : <AlertCircle className="w-3 h-3 text-amber-600" />}
                            {s.is_registered ? 'Registered' : 'Pending'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right pr-3">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSelectedStudent(s); }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                          >
                            View course package <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} records
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                        currentPage === pageNum
                          ? 'bg-teal-50 text-teal-800 border border-teal-300'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>

            {/* Audit Notice */}
            <div className="pt-2 text-[11px] text-slate-400 flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-slate-400 flex items-center justify-center text-[9px] font-bold">i</span>
              <span>Course registrations are recorded by Class Teachers. HOD view serves as an audit and academic record verification tool.</span>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}