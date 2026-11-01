import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  CheckCircle2,
  Edit2,
  X,
  Loader2,
  Save,
  BookOpen,
  Check,
  AlertCircle,
  Download,
  Printer,
  ChevronRight,
  Clock,
  GraduationCap,
  Layers,
  Filter
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function CourseRegistration({ onBack, onSelectStudentProfile }) {
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'detail'

  // Master Data
  const [auditData, setAuditData] = useState(null);
  const [basketSubjects, setBasketSubjects] = useState([]);
  const [availableSemesters, setAvailableSemesters] = useState([]);
  const [selectedSemester, setSelectedSemester] = useState('');
  const [loading, setLoading] = useState(true);

  // List View Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Selected Student for Bottom Preview Card
  const [selectedRowStudentId, setSelectedRowStudentId] = useState(null);

  // Detail View State
  const [activeStudent, setActiveStudent] = useState(null);
  const [dossierData, setDossierData] = useState(null);
  const [dossierLoading, setDossierLoading] = useState(false);

  // Modal State for Package Allocation
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalStudent, setModalStudent] = useState(null);
  const [modalConfig, setModalConfig] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState(new Set());
  const [isSaving, setIsSaving] = useState(false);

  // 1. ക്ലാസ് ടീച്ചറുടെ ബാച്ച് ഡാറ്റയും കോളേജ് ബാസ്കറ്റിലെ യഥാർത്ഥ വിവരങ്ങളും ഫെച്ച് ചെയ്യുന്നു
  const loadInitialData = async () => {
    try {
      setLoading(true);

      // ക്ലാസ് ടീച്ചർക്ക് അസൈൻ ചെയ്തിട്ടുള്ള ക്ലാസിന്റെ വിവരങ്ങൾ
      const auditRes = await teacherService.getCourseRegistrationAudit();
      setAuditData(auditRes);

      // ബാസ്കറ്റിൽ നിന്ന് ലഭ്യമായ സെമസ്റ്ററുകൾ നിർണ്ണയിക്കുന്നു (ഡിഫോൾട്ട്: Semester 5)
      const semList = (auditRes?.baskets || []).map(b => Number(b.semester_number)).filter(Boolean);
      const uniqueSems = Array.from(new Set(semList));
      const activeSem = uniqueSems.length > 0 ? String(uniqueSems[0]) : '5';
      
      setAvailableSemesters(uniqueSems.length > 0 ? uniqueSems : [5]);
      setSelectedSemester(activeSem);

      if (auditRes?.students?.length > 0) {
        setSelectedRowStudentId(auditRes.students[0].student_id || auditRes.students[0].id);
      }
    } catch (err) {
      console.error('Failed to load initial audit:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  // 2. തിരഞ്ഞെടുക്കപ്പെട്ട സെമസ്റ്ററിലെ യഥാർത്ഥ സബ്ജക്റ്റുകൾ ബാസ്കറ്റിൽ നിന്ന് കൊണ്ടുവരുന്നു
  useEffect(() => {
    if (!auditData?.baskets) return;

    const matchedBasket = auditData.baskets.find(
      b => String(b.semester_number) === String(selectedSemester)
    ) || auditData.baskets[0];

    if (matchedBasket?.available_papers) {
      setBasketSubjects(matchedBasket.available_papers);
    } else {
      // API വഴി ലൈവ് ആയി അലോക്കേഷൻ സബ്ജക്റ്റുകൾ കൊണ്ടുവരുന്നു
      apiClient.get('/academics/course-baskets/by-context/', {
        params: { semester: selectedSemester }
      }).then(res => {
        const subs = res.data?.subjects || res.data?.allocated_subjects || [];
        setBasketSubjects(subs.map(s => ({
          item_id: s.basket_item_id || s.id,
          subject_code: s.code || s.subject_code,
          subject_name: s.name || s.subject_name,
          paper_type: s.paper_type || 'CORE',
          credits: s.credits || 4
        })));
      }).catch(() => {
        setBasketSubjects([]);
      });
    }
  }, [selectedSemester, auditData]);

  // 3. വിശദമായ അക്കാദമിക് ഹിസ്റ്ററി (Detail View) ഫെച്ച് ചെയ്യുന്നു
  const loadStudentDossier = async (student) => {
    if (!student) return;
    try {
      setActiveStudent(student);
      setViewMode('detail');
      setDossierLoading(true);

      const studentId = student.student_id || student.id;
      const res = await apiClient.get(`/students/${studentId}/dossier/`);
      setDossierData(res.data);
    } catch (err) {
      console.error('Failed to load student dossier:', err);
      setDossierData(null);
    } finally {
      setDossierLoading(false);
    }
  };

  // 4. സബ്ജക്റ്റ് വൈസ് ഫിൽട്ടറും സെർച്ച് ലോജിക്കും
  const filteredStudents = useMemo(() => {
    return (auditData?.students || []).filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        s.full_name?.toLowerCase().includes(q) ||
        s.student_name?.toLowerCase().includes(q) ||
        String(s.admission_number || '').toLowerCase().includes(q) ||
        String(s.roll_number || '').toLowerCase().includes(q);

      const matchStatus = statusFilter === 'ALL' || s.status === statusFilter;

      // സബ്ജക്റ്റ് വൈസ് ഫിൽട്ടർ: ആ കുട്ടി ഈ സബ്ജക്റ്റ് രജിസ്റ്റർ ചെയ്തിട്ടുണ്ടോ എന്ന് പരിശോധിക്കുന്നു
      let matchSubject = true;
      if (selectedSubjectFilter !== 'ALL') {
        const regPack = (s.registered_package || []).map(p => p.toLowerCase());
        const targetSub = basketSubjects.find(b => String(b.item_id) === String(selectedSubjectFilter) || b.subject_code === selectedSubjectFilter);
        const subName = targetSub?.subject_name?.toLowerCase() || '';
        const subCode = targetSub?.subject_code?.toLowerCase() || '';

        matchSubject = regPack.some(p => p.includes(subName) || p.includes(subCode));
      }

      return matchSearch && matchStatus && matchSubject;
    });
  }, [auditData?.students, searchQuery, statusFilter, selectedSubjectFilter, basketSubjects]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  // തിരഞ്ഞെടുത്ത കുട്ടിയുടെ താഴെയുള്ള പ്രിവ്യൂ വിവരങ്ങൾ
  const selectedRowStudent = useMemo(() => {
    if (!selectedRowStudentId) return filteredStudents[0] || null;
    return (auditData?.students || []).find(
      s => String(s.student_id || s.id) === String(selectedRowStudentId)
    ) || filteredStudents[0] || null;
  }, [auditData?.students, selectedRowStudentId, filteredStudents]);

  // ജമ്പർ നാവിഗേഷൻ (Previous / Next Student)
  const activeStudentIndex = useMemo(() => {
    if (!activeStudent) return -1;
    return (auditData?.students || []).findIndex(
      s => String(s.student_id || s.id) === String(activeStudent.student_id || activeStudent.id)
    );
  }, [auditData?.students, activeStudent]);

  const handleNavigateStudent = (direction) => {
    const all = auditData?.students || [];
    if (all.length === 0) return;
    let nextIdx = activeStudentIndex + direction;
    if (nextIdx < 0) nextIdx = all.length - 1;
    if (nextIdx >= all.length) nextIdx = 0;
    loadStudentDossier(all[nextIdx]);
  };

  // പാക്കേജ് അസൈൻ / എഡിറ്റ് മോഡൽ
  const handleOpenAssignModal = async (student) => {
    try {
      setModalStudent(student);
      setIsModalOpen(true);
      setModalLoading(true);

      const studentId = student.student_id || student.id;
      const enrollmentId = student.enrollment_id;

      const cfg = await teacherService.getRegistrationConfig(studentId, enrollmentId);
      setModalConfig(cfg);

      const papers = cfg?.available_papers || [];
      const validPaperIds = new Set(papers.map(p => String(p.item_id)));

      const currentRegistered = (cfg?.already_registered_ids || [])
        .map(String)
        .filter(id => validPaperIds.has(id));

      const currentIds = new Set(currentRegistered);
      if (currentIds.size === 0 && papers.length > 0) {
        papers.forEach(p => currentIds.add(String(p.item_id)));
      }

      setSelectedItemIds(currentIds);
    } catch (err) {
      console.error('Failed to fetch registration config:', err);
    } finally {
      setModalLoading(false);
    }
  };

  const handleSaveModalRegistration = async () => {
    if (!modalStudent) return;
    try {
      setIsSaving(true);
      const finalIds = Array.from(selectedItemIds);

      await teacherService.saveCompleteRegistration({
        enrollment_id: modalStudent.enrollment_id,
        student_id: modalStudent.student_id || modalStudent.id,
        selected_item_ids: finalIds
      });

      setIsModalOpen(false);
      await loadInitialData();
      if (viewMode === 'detail' && activeStudent) {
        await loadStudentDossier(activeStudent);
      }
    } catch (err) {
      alert('Failed to save registration: ' + (err?.response?.data?.detail || err.message));
    } finally {
      setIsSaving(false);
    }
  };

  // എക്സ്പോർട്ട് CSV
  const handleExportCSV = () => {
    const studentsList = filteredStudents;
    if (studentsList.length === 0) return;

    const headers = ['Student Name', 'Admission No', 'Roll No', 'Semester', 'Registered Courses', 'Status'];
    const rows = studentsList.map(s => [
      `"${s.full_name || s.student_name}"`,
      s.admission_number || s.student_id,
      s.roll_number || '—',
      `Semester ${selectedSemester}`,
      `"${(s.registered_package || []).join(', ')}"`,
      s.status
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Course_Registration_Sem_${selectedSemester}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
      
      {/* ========================================================================= */}
      {/* DETAIL VIEW: സമ്പൂർണ്ണ മൾട്ടി-സെമസ്റ്റർ ഹിസ്റ്ററി                           */}
      {/* ========================================================================= */}
      {viewMode === 'detail' && activeStudent ? (
        <div className="space-y-4">
          
          {/* Breadcrumb Navigation */}
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <div className="flex items-center gap-1.5">
              <span className="hover:text-slate-600 cursor-pointer" onClick={() => setViewMode('list')}>Course Registration</span>
              <span>&gt;</span>
              <span>Semester {selectedSemester}</span>
              <span>&gt;</span>
              <span className="font-bold text-slate-700">{activeStudent.full_name || activeStudent.student_name}</span>
            </div>
            <span>Mon, 06 Oct 2026</span>
          </div>

          {/* Title Bar & Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Course registration</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                View registered courses and academic history for the selected student
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" /> Download registration slip
              </button>
            </div>
          </div>

          {/* Navigation Controls */}
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to batch students
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleNavigateStudent(-1)}
                className="px-3 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                &larr; Previous student
              </button>
              <button
                type="button"
                onClick={() => handleNavigateStudent(1)}
                className="px-3 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                Next student &rarr;
              </button>
            </div>
          </div>

          {/* Student Dossier Header Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-teal-100 text-teal-900 font-black text-base flex items-center justify-center shrink-0 border border-teal-200">
                {(activeStudent.full_name || activeStudent.student_name || 'ST').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900 leading-snug">
                  {activeStudent.full_name || activeStudent.student_name}
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  {activeStudent.admission_number || activeStudent.student_id} | Semester {selectedSemester}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6">
              <div className="text-center">
                <span className="text-2xl font-black text-slate-900 leading-none block">
                  {dossierData?.progression_history?.length || 1}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Semesters</span>
              </div>

              <div className="text-center">
                <span className="text-2xl font-black text-slate-900 leading-none block">
                  {dossierData?.progression_history?.reduce((acc, p) => acc + (p.courses?.length || 6), 0) || basketSubjects.length || 6}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Courses</span>
              </div>

              <div className="text-center">
                <span className="text-2xl font-black text-slate-900 leading-none block">
                  {dossierData?.progression_history?.reduce((acc, p) => acc + (p.courses?.reduce((s, c) => s + (c.credits || 4), 0) || 24), 0) || 24}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">Credits</span>
              </div>

              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <span className="block text-xs font-black text-amber-900">Semester {selectedSemester} Status</span>
                  <span className="block text-[10.5px] text-amber-800 font-medium">
                    {activeStudent.status === 'Registered' ? 'Registration completed · Verified' : 'Awaiting HOD verification'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* യഥാർത്ഥ മൾട്ടി-സെമസ്റ്റർ ഹിസ്റ്ററി ടേബിളുകൾ */}
          {dossierLoading ? (
            <div className="py-20 flex flex-col items-center justify-center space-y-2">
              <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
              <span className="text-xs font-bold text-slate-500">Loading student registration history...</span>
            </div>
          ) : (
            <div className="space-y-4">
              {(dossierData?.progression_history || [
                {
                  sem_number: selectedSemester,
                  is_current: true,
                  courses: basketSubjects.map(b => ({
                    code: b.subject_code,
                    name: b.subject_name,
                    type: b.paper_type || 'Core',
                    credits: b.credits || 4,
                    status: activeStudent.status === 'Registered' ? 'Verified' : 'Pending'
                  }))
                }
              ]).map((semProg, idx) => {
                const semNum = semProg.sem_number || (idx + 1);
                const semCourses = semProg.courses || [];
                const totalCreds = semCourses.reduce((sum, c) => sum + (c.credits || 4), 0);

                return (
                  <div key={idx} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                    <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-sm font-black text-slate-900">
                          Semester {semNum}
                        </h3>
                        {activeStudent.status === 'Registered' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                            <Check className="w-3 h-3 text-emerald-600" /> Verified
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-amber-600" /> Pending verification
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400 font-medium">
                        {semCourses.length} courses registered | {totalCreds} credits
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          <tr>
                            <th className="py-2.5 px-4">Course Code</th>
                            <th className="py-2.5 px-4">Course Name</th>
                            <th className="py-2.5 px-4">Type</th>
                            <th className="py-2.5 px-4 text-center">Credits</th>
                            <th className="py-2.5 px-4 text-right pr-4">Registration Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {semCourses.map((c, cIdx) => (
                            <tr key={cIdx} className="hover:bg-slate-50/50">
                              <td className="py-2.5 px-4 font-mono font-bold text-slate-800">{c.code || c.subject_code}</td>
                              <td className="py-2.5 px-4 font-bold text-slate-900">{c.name || c.subject_name}</td>
                              <td className="py-2.5 px-4 text-slate-600">{c.type || c.paper_type || 'Core'}</td>
                              <td className="py-2.5 px-4 text-center font-mono text-slate-700">{c.credits || 4}</td>
                              <td className="py-2.5 px-4 text-right pr-4">
                                <span className={`text-[11px] font-bold ${
                                  c.status === 'Verified' ? 'text-emerald-700' : 'text-amber-700'
                                }`}>
                                  {c.status || (activeStudent.status === 'Registered' ? 'Verified' : 'Pending')}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (

        /* ========================================================================= */
        /* LIST VIEW: ക്ലാസ് ടീച്ചറുടെ കോഴ്സ് രജിസ്ട്രേഷൻ ലിസ്റ്റ് (image_f2624c.jpg) */
        /* ========================================================================= */
        <div className="space-y-4">
          
          {/* Breadcrumb */}
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <div className="flex items-center gap-1.5">
              <span>Class teacher</span>
              <span>&gt;</span>
              <span>Students</span>
              <span>&gt;</span>
              <span className="font-bold text-slate-700">Course Registration</span>
            </div>
            <span>Mon, 05 Oct 2026</span>
          </div>

          {/* Header Title & Export Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Course Registration</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Student course enrollments · Semester {selectedSemester} · Academic year {auditData?.academic_year || '2026-27'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCSV}
                className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Export enrollments
              </button>
            </div>
          </div>

          {/* 3 Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Students registered</span>
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-black text-slate-900 leading-none">
                  {auditData?.metrics?.registered_count ?? 0} / {auditData?.metrics?.total_enrolled ?? auditData?.students?.length ?? 0}
                </span>
              </div>
              <p className="text-[10px] text-slate-400">Total verified registrations</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Semester credit load</span>
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-black text-slate-900 leading-none">
                  {basketSubjects.reduce((sum, b) => sum + (b.credits || 4), 0) || 24}
                </span>
              </div>
              <p className="text-[10px] text-slate-400">{basketSubjects.length || 6} courses configured in basket</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Outstanding registrations</span>
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-black text-amber-600 leading-none">
                  {String(auditData?.metrics?.pending_count ?? 0).padStart(2, '0')}
                </span>
              </div>
              <p className="text-[10px] text-slate-400">Awaiting course package assignment</p>
            </div>
          </div>

          {/* ഫിൽട്ടർ ബാർ (ബാച്ചും സെക്ഷനും പൂർണ്ണമായി നീക്കം ചെയ്തു; സബ്ജക്റ്റും സെമസ്റ്ററും മാത്രം) */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              {/* Search */}
              <div className="relative min-w-[240px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search student name or admission no."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium"
                />
              </div>

              {/* 1. കോളേജ് ബാസ്കറ്റിൽ നിന്നുള്ള സെമസ്റ്റർ ഡ്രോപ്പ്ഡൗൺ */}
              <select
                value={selectedSemester}
                onChange={(e) => { setSelectedSemester(e.target.value); setCurrentPage(1); }}
                className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#085447] outline-none cursor-pointer"
              >
                {availableSemesters.map(sNum => (
                  <option key={sNum} value={sNum}>
                    Semester {sNum}
                  </option>
                ))}
              </select>

              {/* 2. കോളേജ് ബാസ്കറ്റിലെ യഥാർത്ഥ സബ്ജക്റ്റുകൾ തിരിച്ചുള്ള ഫിൽട്ടർ */}
              <select
                value={selectedSubjectFilter}
                onChange={(e) => { setSelectedSubjectFilter(e.target.value); setCurrentPage(1); }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer max-w-[220px]"
              >
                <option value="ALL">All Courses ({basketSubjects.length})</option>
                {basketSubjects.map((b) => (
                  <option key={b.item_id} value={b.item_id}>
                    {b.subject_code} · {b.subject_name}
                  </option>
                ))}
              </select>

              {/* 3. രജിസ്ട്രേഷൻ സ്റ്റാറ്റസ് ഫിൽട്ടർ */}
              <select
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="Registered">Registered</option>
                <option value="Pending">Pending</option>
              </select>
            </div>

            <span className="text-xs text-slate-400 font-bold px-2">
              {filteredStudents.length} students
            </span>
          </div>

          {/* Roster Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Student / Admission no.</th>
                    <th className="py-3 px-4 text-center">Roll no.</th>
                    <th className="py-3 px-4">Semester</th>
                    <th className="py-3 px-4">Selected courses</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-center">Course Allocation</th>
                    <th className="py-3 px-4 text-right pr-4">History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                        Loading course registration register...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No students found matching your criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s, idx) => {
                      const isSelectedRow = String(s.student_id || s.id) === String(selectedRowStudentId);
                      const isRegistered = s.status === 'Registered';
                      const regCoursesText = (s.registered_package || []).join(', ');

                      return (
                        <tr
                          key={s.student_id || s.enrollment_id}
                          onClick={() => setSelectedRowStudentId(s.student_id || s.id)}
                          className={`cursor-pointer transition ${
                            isSelectedRow ? 'bg-teal-50/40' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{s.full_name || s.student_name}</div>
                            <div className="text-[10px] font-mono text-slate-400">{s.admission_number || s.student_id}</div>
                          </td>

                          <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                            {s.roll_number || String(idx + 1).padStart(2, '0')}
                          </td>

                          <td className="py-3 px-4 text-slate-600 font-bold">
                            Semester {selectedSemester}
                          </td>

                          <td className="py-3 px-4 max-w-xs">
                            <div className="font-bold text-slate-800 text-[11px] truncate">
                              {regCoursesText || 'No courses registered'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {s.registered_package?.length || 0} papers registered
                            </div>
                          </td>

                          <td className="py-3 px-4 text-center">
                            <span className={`text-[11px] font-bold ${
                              isRegistered ? 'text-emerald-700' : 'text-amber-700'
                            }`}>
                              {s.status}
                            </span>
                          </td>

                          <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => handleOpenAssignModal(s)}
                              className={`px-3 py-1 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 ${
                                isRegistered
                                  ? 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'
                                  : 'bg-[#085447] hover:bg-[#064237] text-white'
                              }`}
                            >
                              {isRegistered ? (
                                <>
                                  <Edit2 className="w-3 h-3 text-slate-500" />
                                  <span>Edit Package</span>
                                </>
                              ) : (
                                <span>Assign Package</span>
                              )}
                            </button>
                          </td>

                          <td className="py-3 px-4 text-right pr-4">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                loadStudentDossier(s);
                              }}
                              className="p-1 rounded text-slate-400 hover:text-[#085447] cursor-pointer"
                              title="View student academic history"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-slate-200 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} students
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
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
                          ? 'bg-[#085447] text-white shadow-xs'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Card: തെരഞ്ഞെടുത്ത കുട്ടിയുടെ Semester 5 ബാസ്കറ്റ് പ്രിവ്യൂ */}
          {selectedRowStudent && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-fadeIn">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
                <h3 className="text-sm font-black text-slate-900">
                  {selectedRowStudent.full_name || selectedRowStudent.student_name} · Semester {selectedSemester} Basket Courses
                </h3>
                <span className="text-xs text-slate-400 font-medium">
                  {selectedRowStudent.admission_number || selectedRowStudent.student_id} · Roll {selectedRowStudent.roll_number || '01'}
                </span>
              </div>

              {/* യഥാർത്ഥ ബാസ്കറ്റ് കാർഡുകൾ മാത്രം */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {basketSubjects.map((course, cIdx) => {
                  const isRegistered = (selectedRowStudent.registered_package || []).some(
                    pkg => pkg.toLowerCase().includes(course.subject_name.toLowerCase()) || pkg.toLowerCase().includes(course.subject_code.toLowerCase())
                  );

                  return (
                    <div key={cIdx} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 space-y-1.5">
                      <span className="font-mono text-[10px] font-black text-teal-800">{course.subject_code}</span>
                      <h4 className="font-bold text-xs text-slate-900 line-clamp-1">{course.subject_name}</h4>
                      <p className="text-[10px] text-slate-400">{course.paper_type || 'Core'} · {course.credits || 4} credits</p>
                      <div className={`pt-1 flex items-center gap-1 text-[10px] font-bold ${
                        isRegistered ? 'text-emerald-700' : 'text-amber-700'
                      }`}>
                        {isRegistered ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" /> Registered
                          </>
                        ) : (
                          <>
                            <AlertCircle className="w-3 h-3 text-amber-600" /> Pending
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </div>
      )}

      {/* അലോക്കേഷൻ മോഡൽ */}
      {isModalOpen && modalConfig && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Course Package Allocation · {modalStudent?.full_name || modalStudent?.student_name}
                </h2>
                <p className="text-xs text-slate-500">
                  Semester {selectedSemester} Basket
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {(modalConfig?.available_papers || []).map((paper) => {
                const isSelected = selectedItemIds.has(String(paper.item_id));
                return (
                  <div
                    key={paper.item_id}
                    onClick={() => {
                      const idStr = String(paper.item_id);
                      const updated = new Set(selectedItemIds);
                      if (updated.has(idStr)) updated.delete(idStr);
                      else updated.add(idStr);
                      setSelectedItemIds(updated);
                    }}
                    className={`p-3.5 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                      isSelected
                        ? 'bg-[#085447]/5 border-[#085447] shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-5 h-5 rounded-md flex items-center justify-center border transition ${
                        isSelected ? 'bg-[#085447] border-[#085447] text-white' : 'bg-white border-slate-300'
                      }`}>
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                      </div>
                      <div>
                        <div className="font-bold text-xs text-slate-900">{paper.name}</div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {paper.code} · Faculty: {paper.faculty_name || 'Faculty Assigned'}
                        </div>
                      </div>
                    </div>

                    <span className="text-[10px] font-bold text-slate-400">
                      {paper.credits || 4} Cr
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveModalRegistration}
                disabled={isSaving}
                className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Package ({selectedItemIds.size})</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}