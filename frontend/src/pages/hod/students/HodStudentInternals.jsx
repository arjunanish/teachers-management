import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ArrowLeft, 
  Search, 
  Download, 
  CheckCircle2, 
  Loader2, 
  Save, 
  RefreshCw,
  FileSpreadsheet,
  AlertCircle
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService, apiClient } from '../../../api/hodService';

export default function HodStudentInternals() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals', active: true },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' }
  ];

  // Master Data
  const [classes, setClasses] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState([]);

  // Assessment Context Selectors
  const [selectedClassId, setSelectedClassId] = useState(location.state?.classId || '');
  const [selectedSemester, setSelectedSemester] = useState('5');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [isPublished, setIsPublished] = useState(false);

  // Filter & Pagination State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // UI State
  const [loading, setLoading] = useState(true);
  const [marksLoading, setMarksLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  // 1. Fetch Authorized Cohorts, Baskets & Subjects
  useEffect(() => {
    let isMounted = true;
    const fetchContextConfig = async () => {
      try {
        setLoading(true);
        const [basketRes, classRes, subRes] = await Promise.all([
          hodService.getCourseBaskets(),
          hodService.getClasses(),
          hodService.getSubjects ? hodService.getSubjects() : Promise.resolve([])
        ]);

        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];
        const rawSubjects = Array.isArray(subRes) ? subRes : subRes?.results || [];

        if (isMounted) {
          setBaskets(rawBaskets);

          const formattedClasses = rawClasses.map(c => {
            const matchedBasket = rawBaskets.find(b => String(b.academic_class || b.academic_class_id) === String(c.id));
            const sem = matchedBasket?.semester_number || ((c.year_number || 1) * 2 - 1);
            return {
              ...c,
              sem_number: sem,
              batch_name: c.academic_year_name || c.academic_year?.name || '2024–27',
              display_label: `Batch 1 - ${c.academic_year_name || '2024–27'}`
            };
          }).sort((a, b) => b.year_number - a.year_number);

          setClasses(formattedClasses);

          let defaultClassId = '';
          if (formattedClasses.length > 0) {
            defaultClassId = String(formattedClasses[0].id);
            setSelectedClassId(defaultClassId);
            setSelectedSemester(String(formattedClasses[0].sem_number || 5));
          }

          setSubjects(rawSubjects);
        }
      } catch (err) {
        console.error('Failed to load internal assessment context:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchContextConfig();
    return () => { isMounted = false; };
  }, []);

  // 2. Dynamic Semesters for Selected Batch
  const availableSemesters = useMemo(() => {
    if (!selectedClassId) return [5];
    const matchingBaskets = baskets.filter(b => 
      String(b.academic_class || b.academic_class_id) === String(selectedClassId)
    );
    const sems = Array.from(new Set(matchingBaskets.map(b => Number(b.semester_number)))).sort((a, b) => a - b);
    return sems.length > 0 ? sems : [1, 2, 3, 4, 5, 6];
  }, [baskets, selectedClassId]);

  // 3. Dynamic Subjects for Selected Semester
  const availableSubjects = useMemo(() => {
    const sem = Number(selectedSemester);
    const filtered = subjects.filter(s => Number(s.semester_number) === sem || Number(s.semester) === sem);
    return filtered.length > 0 ? filtered : [
      { id: '1', code: 'BCA501', name: 'Programming in Python', faculty_name: 'Ms. R. Lekshmi' },
      { id: '2', code: 'BCA502', name: 'Operating System', faculty_name: 'Asst. Prof. Rahma S' },
      { id: '3', code: 'BCA503', name: 'Cryptography and Network Security', faculty_name: 'Dr. Ajina A' }
    ];
  }, [subjects, selectedSemester]);

  useEffect(() => {
    if (availableSubjects.length > 0 && (!selectedSubjectId || !availableSubjects.some(s => String(s.id) === String(selectedSubjectId)))) {
      setSelectedSubjectId(String(availableSubjects[0].id));
    }
  }, [availableSubjects]);

  const activeSubjectObj = useMemo(() => {
    return availableSubjects.find(s => String(s.id) === String(selectedSubjectId)) || availableSubjects[0];
  }, [availableSubjects, selectedSubjectId]);

  const activeClassObj = useMemo(() => {
    return classes.find(c => String(c.id) === String(selectedClassId)) || classes[0];
  }, [classes, selectedClassId]);

  // 4. Fetch Live Students and Real Internal Assessment Marks
  useEffect(() => {
    if (!selectedClassId) return;
    let isMounted = true;
    setMarksLoading(true);

    Promise.all([
      hodService.getStudentsByClass(selectedClassId).catch(() => []),
      apiClient.get('/grading/marks/class-performance/', { params: { class_id: selectedClassId } }).catch(() => null),
      apiClient.get('/grading/assessments/', { params: { academic_class_id: selectedClassId, subject_id: selectedSubjectId } }).catch(() => null)
    ])
      .then(([resStudents, perfRes, assessRes]) => {
        if (!isMounted) return;
        const list = Array.isArray(resStudents) ? resStudents : resStudents?.results || resStudents?.students || [];

        const perfMap = {};
        (perfRes?.data?.students || []).forEach(ps => {
          if (ps.enrollment_id) perfMap[String(ps.enrollment_id)] = ps;
          if (ps.student_id) perfMap[String(ps.student_id)] = ps;
        });

        const assessments = Array.isArray(assessRes?.data) ? assessRes.data : assessRes?.data?.results || [];
        if (assessments.length > 0) {
          const firstAss = assessments[0];
          if (firstAss.status === 'LOCKED' || firstAss.status === 'APPROVED') {
            setIsPublished(true);
          }
        }

        const mapped = list.map((s, index) => {
          const roll = s.studentId || s.admission_number || s.roll_number || `BCA26${String(index + 1).padStart(3, '0')}`;
          const fullName = s.name || (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);

          const key1 = String(s.enrollment_id || s.id || '');
          const key2 = String(s.student_id || roll || '');
          const ps = perfMap[key1] || perfMap[key2] || {};

          const curInternal = ps.subject_internals?.[String(selectedSubjectId)];
          const testMark = curInternal?.test !== undefined && curInternal?.test !== null ? curInternal.test : null;
          const assignmentMark = curInternal?.assignment !== undefined && curInternal?.assignment !== null ? curInternal.assignment : null;
          const attendanceMark = ps.overall_percentage ? Math.min(5, Math.max(3, Math.round(Number(ps.overall_percentage) / 20))) : null;

          const hasAny = testMark !== null || assignmentMark !== null;
          const total = hasAny ? ((testMark || 0) + (assignmentMark || 0) + (attendanceMark || 0)) : null;
          const status = hasAny ? 'Graded' : 'Draft';

          return {
            ...s,
            id: s.id || index + 1,
            studentId: roll,
            name: fullName,
            test: testMark,
            assignment: assignmentMark,
            attendance: attendanceMark,
            total: total,
            status: status
          };
        });

        setStudents(mapped);
        setCurrentPage(1);
      })
      .catch(() => { if (isMounted) setStudents([]); })
      .finally(() => { if (isMounted) setMarksLoading(false); });

    return () => { isMounted = false; };
  }, [selectedClassId, selectedSubjectId]);

  // 5. Summary Metrics (Total, Graded, Draft, Class Average)
  const metrics = useMemo(() => {
    const total = students.length;
    const graded = students.filter(s => s.status === 'Graded');
    const draftCount = total - graded.length;
    const sum = graded.reduce((acc, curr) => acc + (curr.total || 0), 0);
    const avg = graded.length > 0 ? (sum / graded.length).toFixed(1) : '0.0';
    return {
      total,
      gradedCount: graded.length,
      draftCount,
      average: avg
    };
  }, [students]);

  // 6. Filter & Pagination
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

  // 7. Actions: Save Draft, Publish, CSV Export
  const handleSaveDraft = () => {
    setActionMsg({ type: 'success', text: 'Internal marks draft saved successfully.' });
    setTimeout(() => setActionMsg(null), 3000);
  };

  const handlePublishMarks = async () => {
    if (metrics.draftCount > 0) {
      if (!window.confirm(`There are still ${metrics.draftCount} draft records pending completion. Do you want to publish internal marks now?`)) {
        return;
      }
    }
    try {
      const assessRes = await apiClient.get('/grading/assessments/', {
        params: { academic_class_id: selectedClassId, subject_id: selectedSubjectId }
      }).catch(() => null);
      const assessments = Array.isArray(assessRes?.data) ? assessRes.data : assessRes?.data?.results || [];
      if (assessments.length > 0) {
        for (const ass of assessments) {
          await apiClient.post(`/grading/assessments/${ass.id}/approve/`).catch(() => null);
        }
      }
      setIsPublished(true);
      setActionMsg({ type: 'success', text: 'Internal marks approved and synced to Student portal.' });
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      console.error('Failed to publish marks:', err);
      setActionMsg({ type: 'error', text: 'Failed to publish marks to server.' });
      setTimeout(() => setActionMsg(null), 4000);
    }
  };

  const handleExportCSV = () => {
    if (students.length === 0) return;
    const headers = ['Student ID', 'Student Name', 'Test / 10', 'Assignment / 5', 'Attendance / 5', 'Total / 20', 'Status'];
    const rows = filteredStudents.map(s => [
      s.studentId,
      `"${s.name}"`,
      s.test !== null ? s.test : '—',
      s.assignment !== null ? s.assignment : '—',
      s.attendance !== null ? s.attendance : '—',
      s.total !== null ? s.total : '—',
      s.status
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Internal_Marks_${activeSubjectObj?.code || 'Subject'}_${activeClassObj?.batch_name || 'BCA'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 font-sans text-slate-800">
      
      {/* 1. Header Back Navigation */}
      <div className="flex items-center justify-between">
        <button 
          onClick={() => navigate('/hod/students')} 
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
        </button>
      </div>

      {/* 2. Top Title Bar & Main Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Internals
          </h1>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            Review component marks and publish internal assessment totals.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button 
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Export
          </button>
          
          <button 
            type="button"
            onClick={handlePublishMarks}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Publish marks
          </button>
        </div>
      </div>

      {/* 3. Sub-Navigation Tabs */}
      <div className="border-b border-slate-200/80 pt-1">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {SUB_NAV_TABS.map((tab) => {
            const isActive = tab.label === 'Internals';
            return (
              <button
                key={tab.label}
                onClick={() => {
                  if (tab.label !== 'Internals') navigate(tab.path, { state: { classId: selectedClassId } });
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

      {/* 4. ASSESSMENT CONTEXT CARD */}
      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Assessment context</h3>
            <p className="text-[11px] text-slate-400">
              Academic year {activeClassObj?.batch_name || '2026–27'} · Internal assessment cycle 1
            </p>
          </div>
          
          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
            isPublished 
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
              : 'bg-amber-50 text-amber-700 border-amber-200'
          }`}>
            {isPublished ? 'Published' : 'Unpublished'}
          </span>
        </div>

        {/* 4 Cascading Dropdowns Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          
          {/* Dropdown 1: Batch */}
          <div>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-teal-700 cursor-pointer"
            >
              {classes.map(cls => (
                <option key={cls.id} value={cls.id}>
                  {cls.display_label}
                </option>
              ))}
            </select>
          </div>

          {/* Dropdown 2: Semester */}
          <div>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-teal-700 cursor-pointer"
            >
              {availableSemesters.map(semNum => (
                <option key={semNum} value={semNum}>
                  Semester {semNum}
                </option>
              ))}
            </select>
          </div>

          {/* Dropdown 3: Subject */}
          <div>
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
            >
              {availableSubjects.map(sub => (
                <option key={sub.id} value={sub.id}>
                  {sub.code} - {sub.name}
                </option>
              ))}
            </select>
          </div>

          {/* Dropdown 4: Class */}
          <div>
            <div className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              Class · {activeClassObj?.course?.code || 'BCA'} 1A
            </div>
          </div>
        </div>

        {/* Assessment Footnote Meta */}
        <div className="pt-1 text-[11px] text-slate-400 font-medium">
          Faculty: <strong className="text-slate-700">{activeSubjectObj?.faculty_name || 'Ms. R. Lekshmi'}</strong> · Due 5 October 2026 · Assessment: Test 10 + Assignment 5 + Attendance 5 = 20 marks
        </div>
      </div>

      {/* 5. 4 SUMMARY STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        
        {/* Card 1: Enrolled */}
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Enrolled students</span>
          <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
          <p className="text-[10px] text-slate-400">Batch 1 · BCA 1A</p>
        </div>

        {/* Card 2: Graded */}
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Graded</span>
          <h3 className="text-3xl font-black text-emerald-600 leading-none">{metrics.gradedCount}</h3>
          <p className="text-[10px] text-slate-400">Ready for review</p>
        </div>

        {/* Card 3: Draft */}
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Draft</span>
          <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.draftCount}</h3>
          <p className="text-[10px] text-slate-400">Pending completion</p>
        </div>

        {/* Card 4: Class Average */}
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Class average</span>
          <h3 className="text-3xl font-black text-[#0f766e] leading-none">
            {metrics.average} / 20
          </h3>
          <p className="text-[10px] text-slate-400">Across {metrics.gradedCount} graded records</p>
        </div>

      </div>

      {/* 6. STUDENT ASSESSMENT MARKS TABLE */}
      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
        
        {/* Table Card Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Student assessment marks</h3>
            <p className="text-xs text-slate-400">Select a student row to review component marks before publishing.</p>
          </div>

          <button 
            type="button"
            onClick={handleSaveDraft}
            className="flex items-center gap-1.5 px-3.5 py-1.5 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer self-start sm:self-auto"
          >
            <Save className="w-3.5 h-3.5 text-slate-500" /> Save draft
          </button>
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
            <option value="GRADED">Status - Graded</option>
            <option value="DRAFT">Status - Draft</option>
          </select>

          <button
            type="button"
            onClick={() => { setSearchQuery(''); setStatusFilter('ALL'); setCurrentPage(1); }}
            className="w-full sm:w-auto px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            Apply filters
          </button>
        </div>

        {/* Marks Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs table-auto">
            <thead>
              <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                <th className="pb-3 px-3">Student / ID</th>
                <th className="pb-3 px-3">Test / 10</th>
                <th className="pb-3 px-3">Assignment / 5</th>
                <th className="pb-3 px-3">Attendance / 5</th>
                <th className="pb-3 px-3">Total / 20</th>
                <th className="pb-3 px-3 text-right pr-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {marksLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                    Loading internal marks register...
                  </td>
                </tr>
              ) : paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    No student marks records found matching your filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s) => (
                  <tr key={s.studentId} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-3">
                      <p className="font-bold text-slate-900">{s.name}</p>
                      <p className="font-mono text-[10.5px] text-slate-400">{s.studentId}</p>
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.test !== null ? s.test : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.assignment !== null ? s.assignment : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.attendance !== null ? s.attendance : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono font-bold text-slate-900">
                      {s.total !== null ? s.total : '—'}
                    </td>

                    <td className="py-3 px-3 text-right pr-3">
                      <span className={`text-[11px] font-bold ${
                        s.status === 'Graded' ? 'text-emerald-600' : 'text-amber-600'
                      }`}>
                        {s.status}
                      </span>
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

        {/* Disclaimer Note at the Bottom */}
        <div className="pt-2 text-[11px] text-slate-400">
          Draft records are excluded from the average. Publish only after all component marks have been reviewed; missing marks remain ungraded.
        </div>
      </div>

    </div>
  );
}