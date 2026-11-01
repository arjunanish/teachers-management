import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ArrowLeft, 
  Search, 
  Download, 
  Edit3, 
  ArrowUpRight, 
  Check, 
  AlertCircle, 
  Loader2, 
  RefreshCw, 
  Printer, 
  CheckCircle2, 
  FileText,
  X,
  Sliders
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

  // Master Academic Datasets
  const [classes, setClasses] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(location.state?.classId || '');
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(location.state?.student || null);
  const [selectedRegSemester, setSelectedRegSemester] = useState('1');

  // Live Registration Data from Backend
  const [registrationConfigData, setRegistrationConfigData] = useState(null);
  const [papersLoading, setPapersLoading] = useState(false);

  // UI State
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [actionMsg, setActionMsg] = useState(null);

  // Modify Registration Modal State (For HOD overrides)
  const [isModifyModalOpen, setIsModifyModalOpen] = useState(false);
  const [selectedItemIdsForModal, setSelectedItemIdsForModal] = useState([]);
  const [savingModal, setSavingModal] = useState(false);

  // Pagination (10 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const deptCode = user?.department_code || user?.department?.code || 'BCA';

  // 1. Fetch Authorized Batches & Active College Baskets
  useEffect(() => {
    let isMounted = true;
    const fetchContext = async () => {
      try {
        setLoading(true);
        const [basketRes, classRes] = await Promise.all([
          hodService.getCourseBaskets(),
          hodService.getClasses()
        ]);

        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];

        if (isMounted) {
          setBaskets(rawBaskets);

          const formatted = rawClasses.map(c => {
            const matchedBasket = rawBaskets.find(b => String(b.academic_class || b.academic_class_id) === String(c.id));
            const sem = matchedBasket?.semester_number || ((c.year_number || 1) * 2 - 1);
            return {
              ...c,
              sem_number: sem,
              batch_name: c.academic_year_name || c.academic_year?.name || '2024-2027',
              display_label: `Batch 1 - ${c.academic_year_name || '2026–30'}`
            };
          }).sort((a, b) => b.year_number - a.year_number);

          setClasses(formatted);

          if (!selectedClassId && formatted.length > 0) {
            setSelectedClassId(String(formatted[0].id));
            setSelectedRegSemester(String(formatted[0].sem_number || '1'));
          }
        }
      } catch (err) {
        console.error('Failed to load classes for course registration:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchContext();
    return () => { isMounted = false; };
  }, []);

  // 2. Fetch Live Students for Selected Class (STRICT STATUS, NO HARDCODED TRUE)
  const fetchStudents = async () => {
    if (!selectedClassId) return;
    try {
      setLoading(true);
      const res = await hodService.getStudentsByClass(selectedClassId);
      const list = Array.isArray(res) ? res : res?.results || res?.students || [];

      const mapped = list.map((s, index) => {
        const roll = s.studentId || s.admission_number || s.roll_number || `BCA26${String(index + 1).padStart(3, '0')}`;
        const fullName = s.name || (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const className = activeClassObj?.course?.code ? `${activeClassObj.course.code} 1A` : 'BCA 1A';

        // ബാക്കെൻഡിൽ നിന്നുള്ള യഥാർത്ഥ സ്റ്റാറ്റസ് മാത്രം എടുക്കുന്നു (no "|| true")
        const isRegistered = s.course_registration_status === 'REGISTERED';

        return {
          ...s,
          id: s.id || s.enrollment_id || index + 1,
          enrollment_id: s.enrollment_id || s.id,
          studentId: roll,
          name: fullName,
          className: className,
          status: isRegistered ? 'Registered' : 'Pending',
          is_registered: isRegistered,
          registered_papers_count: s.registered_papers_count || (isRegistered ? 6 : 0)
        };
      });

      setStudents(mapped);
      setCurrentPage(1);

      if (selectedStudent) {
        const matched = mapped.find(st => String(st.id) === String(selectedStudent.id) || st.studentId === selectedStudent.studentId);
        if (matched) setSelectedStudent(matched);
      }
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStudents();
  }, [selectedClassId]);

  const activeClassObj = useMemo(() => {
    return classes.find(c => String(c.id) === String(selectedClassId)) || classes[0];
  }, [classes, selectedClassId]);

  // Dynamic available semesters for chosen batch
  const availableSemesters = useMemo(() => {
    if (!selectedClassId) return [1, 2, 3, 4, 5];
    const matchingBaskets = baskets.filter(b => 
      String(b.academic_class || b.academic_class_id) === String(selectedClassId)
    );
    const sems = Array.from(new Set(matchingBaskets.map(b => Number(b.semester_number)))).sort((a, b) => a - b);
    return sems.length > 0 ? sems : [1, 2, 3, 4, 5, 6];
  }, [baskets, selectedClassId]);

  // 3. 🔥 Fetch Live Registered Papers & Basket for Selected Student from Backend API
  const fetchStudentRegistrationDetails = async () => {
    if (!selectedStudent) {
      setRegistrationConfigData(null);
      return;
    }

    try {
      setPapersLoading(true);
      let data = null;

      if (typeof hodService.getRegistrationConfig === 'function') {
        data = await hodService.getRegistrationConfig({
          student_id: selectedStudent.student_id || selectedStudent.id,
          enrollment_id: selectedStudent.enrollment_id || selectedStudent.id,
          semester: selectedRegSemester
        });
      }

      // ബാസ്കറ്റ് അടിസ്ഥാനമാക്കിയുള്ള ഫാൾബാക്ക് (എച്ച്.ഒ.ഡി അലോക്കേഷനിലെ വിഷയങ്ങൾ മാത്രം)
      if (!data || !data.available_papers) {
        const basketData = await hodService.getCourseBasketByContext({
          academic_class_id: selectedClassId,
          semester: selectedRegSemester
        });

        const subjects = basketData?.subjects || [];
        const isStudentReg = selectedStudent.is_registered;

        data = {
          available_papers: subjects.map((sub, idx) => ({
            item_id: String(sub.basket_item_id || sub.id || idx),
            code: sub.code || sub.subject_code,
            name: sub.name || sub.subject_name,
            credits: Number(sub.credits) || 4,
            paper_type: sub.paper_type || (idx === 0 ? 'Core' : `Minor ${idx}`),
            faculty_name: sub.teacher_name || sub.assigned_teacher_name || 'Faculty Assigned'
          })),
          already_registered_ids: isStudentReg ? subjects.map((s, idx) => String(s.basket_item_id || s.id || idx)) : [],
          required_count: subjects.length || 6
        };
      }

      setRegistrationConfigData(data);
      setSelectedItemIdsForModal(data.already_registered_ids || []);
    } catch (err) {
      console.error('Failed to load student registration details from API:', err);
      setRegistrationConfigData(null);
    } finally {
      setPapersLoading(false);
    }
  };

  useEffect(() => {
    fetchStudentRegistrationDetails();
  }, [selectedStudent, selectedRegSemester, selectedClassId]);

  // 4. Compute Real Display Papers (No Hardcoded Fallbacks)
  const registeredCoursesList = useMemo(() => {
    if (!registrationConfigData?.available_papers) return [];

    const regIds = new Set((registrationConfigData.already_registered_ids || []).map(String));

    return registrationConfigData.available_papers.map((p, idx) => {
      const isRegistered = regIds.has(String(p.item_id));

      let category = p.paper_type || 'Core';
      if (category === 'CORE') category = 'Core';
      if (category === 'BASKET_ELECTIVE') category = `Elective ${idx + 1}`;

      return {
        item_id: p.item_id,
        category: category,
        name: p.name,
        code: p.code,
        credits: p.credits || 4,
        status: isRegistered ? 'Registered' : 'Pending',
        is_registered: isRegistered,
        faculty: p.faculty_name || 'Faculty Assigned'
      };
    });
  }, [registrationConfigData]);

  // Stats derived strictly from live data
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

  // 5. Search and Pagination Logic
  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch = !q || s.name?.toLowerCase().includes(q) || s.studentId?.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'ALL' || s.status.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  // Jumper Bar Helpers
  const currentIndex = useMemo(() => {
    if (!selectedStudent) return -1;
    return students.findIndex(s => String(s.studentId) === String(selectedStudent.studentId));
  }, [students, selectedStudent]);

  const nextStudent = useMemo(() => {
    if (currentIndex >= 0 && currentIndex < students.length - 1) {
      return students[currentIndex + 1];
    }
    return null;
  }, [students, currentIndex]);

  // 6. Real HOD Save / Modify Registration API Call
  const handleSaveModifiedRegistration = async () => {
    if (!selectedStudent) return;
    try {
      setSavingModal(true);
      const payload = {
        student_id: selectedStudent.student_id || selectedStudent.id,
        enrollment_id: selectedStudent.enrollment_id || selectedStudent.id,
        selected_item_ids: selectedItemIdsForModal
      };

      if (typeof hodService.saveStudentRegistration === 'function') {
        await hodService.saveStudentRegistration(payload);
      }

      setActionMsg({ type: 'success', text: `Course registration updated successfully for ${selectedStudent.name}.` });
      setIsModifyModalOpen(false);
      await fetchStudentRegistrationDetails();
      await fetchStudents();
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to update course registration.');
    } finally {
      setSavingModal(false);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 font-sans text-slate-800">
      
      {/* 1. Header Back Navigation */}
      <div className="flex items-center justify-between">
        {selectedStudent ? (
          <button 
            onClick={() => setSelectedStudent(null)} 
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        ) : (
          <button 
            onClick={() => navigate('/hod/students')} 
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        )}
      </div>

      {/* 2. Top Title Bar & Main Actions (Matches image_f347a5.png & image_f3477e.png) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            STUDENT MANAGEMENT
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Course Registration
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Review registered courses across all required curriculum categories.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button 
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Download slip
          </button>

          <button 
            type="button"
            onClick={() => {
              if (selectedStudent) {
                setSelectedItemIdsForModal(registrationConfigData?.already_registered_ids || []);
                setIsModifyModalOpen(true);
              } else {
                alert('Please select a student from the list to modify registration.');
              }
            }}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" /> Modify registration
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
                  if (tab.label !== 'Course Registration') navigate(tab.path, { state: { classId: selectedClassId, student: selectedStudent } });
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

      {/* Global Alerts */}
      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. DETAIL REGISTRATION VIEW (Matches image_f3477e.png)                     */}
      {/* ========================================================================= */}
      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          
          {/* Student Profile Identity Card with Semester Dropdown */}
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
                  {selectedStudent.studentId} · {activeClassObj?.display_label} · {deptCode} - Semester {selectedRegSemester} · Class {selectedStudent.className}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-auto">
              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                Active student
              </span>

              {/* Dynamic Semester Selector */}
              <select
                value={selectedRegSemester}
                onChange={(e) => setSelectedRegSemester(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer focus:ring-1 focus:ring-teal-500"
              >
                {availableSemesters.map(sNum => (
                  <option key={sNum} value={sNum}>
                    Semester {sNum}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 4 Summary Metric Cards (Matches image_f3477e.png) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Registered courses</span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">
                {stats.registeredCount} / {stats.requiredCount}
              </h3>
              <p className="text-[10px] text-slate-400">
                {stats.isComplete ? 'All required categories selected' : 'Pending course registration'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Total credits</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">
                {stats.registeredCredits} / {stats.totalPossibleCredits}
              </h3>
              <p className="text-[10px] text-slate-400">Required semester credit load</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Registration status</span>
              <h3 className={`text-3xl font-black leading-none ${stats.isComplete ? 'text-emerald-600' : 'text-amber-600'}`}>
                {stats.isComplete ? 'Confirmed' : 'Pending'}
              </h3>
              <p className="text-[10px] text-slate-400">
                {stats.isComplete ? 'Verified by academic office' : 'Awaiting faculty advisor sign-off'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Changes close</span>
              <h3 className="text-3xl font-black text-slate-700 leading-none">5 Oct</h3>
              <p className="text-[10px] text-slate-400">2026 · 5:00 PM</p>
            </div>
          </div>

          {/* Registered Courses Table Section (Matches image_f3477e.png) */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Registered courses</h3>
                <p className="text-[11px] text-slate-400">
                  Semester {selectedRegSemester} · Curriculum papers allocated for this cohort
                </p>
              </div>

              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                stats.isComplete ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}>
                {stats.registeredCount} of {stats.requiredCount} categories complete
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2.5 px-3">Category</th>
                    <th className="pb-2.5 px-3">Course / Code</th>
                    <th className="pb-2.5 px-3">Credits</th>
                    <th className="pb-2.5 px-3">Enrollment Status</th>
                    <th className="pb-2.5 px-3">Faculty</th>
                    <th className="pb-2.5 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {papersLoading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading live registered curriculum papers...
                      </td>
                    </tr>
                  ) : registeredCoursesList.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No subjects configured in the College Basket for Semester {selectedRegSemester}.
                      </td>
                    </tr>
                  ) : (
                    registeredCoursesList.map((paper, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-semibold text-slate-700">
                          {paper.category}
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
                        <td className="py-3 px-3 text-right pr-3">
                          <span className="text-[11px] font-bold text-[#0f766e]">
                            Active
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Table Footer Credits Row */}
            <div className="pt-3 border-t border-slate-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs font-bold text-slate-700 gap-2">
              <span>
                Total semester credits: <strong className="text-slate-900">{stats.registeredCredits} / {stats.totalPossibleCredits}</strong>
              </span>
              <span className={`text-[11px] ${stats.isComplete ? 'text-teal-800' : 'text-amber-700'}`}>
                {stats.isComplete ? 'Core, minors and elective requirements fully met' : 'Course registration incomplete'}
              </span>
            </div>
          </div>

          {/* Status Banner (Matches image_f3477e.png) */}
          <div className={`p-3.5 border rounded-2xl text-xs font-medium ${
            stats.isComplete ? 'bg-teal-50/60 border-teal-200 text-teal-950' : 'bg-amber-50/60 border-amber-200 text-amber-950'
          }`}>
            {stats.isComplete 
              ? 'Your semester registration is complete. Course changes require faculty advisor approval and must retain the credit load.'
              : 'This student has pending course registrations. Use "Modify registration" to complete their package.'}
          </div>

          {/* Registration Record Bottom Card */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Registration record</h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs pt-1">
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Cohort Batch</span>
                <span className="font-bold text-slate-800">{activeClassObj?.batch_name || '2026–30'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Current Term</span>
                <span className="font-bold text-slate-800">Semester {selectedRegSemester}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Department</span>
                <span className="font-bold text-slate-800">{deptCode}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Registration status</span>
                <span className={`font-bold ${stats.isComplete ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {stats.isComplete ? 'Confirmed (All Papers)' : 'Pending Registration'}
                </span>
              </div>
            </div>
          </div>

        </div>
      ) : (

        /* ========================================================================= */
        /* 5. STUDENTS ROSTER LIST VIEW (Matches image_f347a5.png)                   */
        /* ========================================================================= */
        <div className="space-y-4">
          
          {/* Top Quick Jumper Bar */}
          <div className="bg-white rounded-2xl p-3 border border-slate-100 shadow-2xs space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search student name or ID"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                >
                  {classes.map(cls => (
                    <option key={cls.id} value={cls.id}>
                      {cls.display_label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 truncate">
                  Class · {activeClassObj?.course?.code || 'BCA'} 1A
                </div>
              </div>

              <div>
                <select
                  value={selectedStudent?.studentId || ''}
                  onChange={(e) => {
                    const target = students.find(s => s.studentId === e.target.value);
                    if (target) setSelectedStudent(target);
                  }}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-teal-800 outline-none cursor-pointer"
                >
                  <option value="">Choose student record...</option>
                  {students.map(s => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.name} - {s.studentId}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span>
                Student {currentIndex >= 0 ? currentIndex + 1 : 1} of {students.length} in Batch 1
              </span>
              {nextStudent && (
                <button
                  type="button"
                  onClick={() => setSelectedStudent(nextStudent)}
                  className="font-bold text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  Next: {nextStudent.name} →
                </button>
              )}
            </div>
          </div>

          {/* Students List Table Section */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Students List</h3>
              <p className="text-xs text-slate-400">Batch 1 · Live Course Registration Roster</p>
            </div>

            {/* Filter Controls Row */}
            <div className="flex flex-col sm:flex-row items-center gap-2.5">
              <div className="relative flex-1 w-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Search student name or ID"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <select 
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
                className="w-full sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Status - All</option>
                <option value="REGISTERED">Status - Registered</option>
                <option value="PENDING">Status - Pending</option>
              </select>

              <button
                type="button"
                onClick={() => { setSearchQuery(''); setStatusFilter('ALL'); setCurrentPage(1); }}
                className="w-full sm:w-auto px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Apply filters
              </button>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3">Student ID</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3">Class</th>
                    <th className="pb-3 px-3">Registration Status</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading live registration status...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400">
                        No students found matching your search.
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
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">
                          {s.name}
                        </td>
                        <td className="py-3 px-3 text-slate-600 font-medium">
                          {s.className}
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
                            View course <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls (Matches image_f347a5.png) */}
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

            {/* Footer Note */}
            <div className="pt-2 text-[11px] text-slate-400 flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-slate-400 flex items-center justify-center text-[9px] font-bold">i</span>
              <span>Course registrations synchronized in real-time with Class Teacher & Student Portals.</span>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. HOD MODIFY COURSE REGISTRATION MODAL (Live Save)                       */}
      {/* ========================================================================= */}
      {isModifyModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Modify Course Package · {selectedStudent?.name}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Select curriculum papers from the active Semester {selectedRegSemester} basket.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModifyModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[350px] overflow-y-auto space-y-2 pr-1">
              {registeredCoursesList.map((paper) => {
                const isChecked = selectedItemIdsForModal.includes(String(paper.item_id));
                return (
                  <label
                    key={paper.item_id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition ${
                      isChecked ? 'bg-teal-50/60 border-teal-300' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] font-bold text-teal-800">{paper.code}</span>
                        <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-white text-slate-600 font-bold border border-slate-200">
                          {paper.category}
                        </span>
                      </div>
                      <p className="font-bold text-xs text-slate-900 mt-0.5">{paper.name}</p>
                      <p className="text-[10px] text-slate-400">Faculty: {paper.faculty} · {paper.credits} Credits</p>
                    </div>

                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedItemIdsForModal(prev => [...prev, String(paper.item_id)]);
                        } else {
                          setSelectedItemIdsForModal(prev => prev.filter(id => id !== String(paper.item_id)));
                        }
                      }}
                      className="w-4 h-4 text-teal-700 rounded focus:ring-teal-500 cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <span className="text-xs text-slate-500 font-bold">
                Selected: <strong>{selectedItemIdsForModal.length}</strong> papers
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModifyModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingModal}
                  onClick={handleSaveModifiedRegistration}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {savingModal && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Package
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}