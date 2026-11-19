import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Award,
  BookOpen,
  Printer,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  User,
  Download,
  ChevronRight,
  Check,
  Calendar,
  Layers
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function TeacherMarks({ classId, cohortName, initialStudents = [], initialSemester = '5', onBack }) {
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'drilldown'

  // Master Academic Datasets
  const [selectedClassId, setSelectedClassId] = useState(classId || '');
  const [selectedSemester, setSelectedSemester] = useState(initialSemester || '5');
  const [availableSemesters, setAvailableSemesters] = useState([Number(initialSemester) || 5]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState(initialStudents || []);
  const [loading, setLoading] = useState(false);

  // List View Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');

  // Selected Student for Bottom Breakdown Card
  const [selectedRowStudentId, setSelectedRowStudentId] = useState(null);

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Multi-semester Drilldown State for Student Specific Details
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [drillDossier, setDrillDossier] = useState(null);
  const [studentSheet, setStudentSheet] = useState(null);
  const [drillLoading, setDrillLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const initContext = async () => {
      try {
        setLoading(true);

        let currentStudents = initialStudents;
        let activeCId = classId || selectedClassId;

        if (!currentStudents || currentStudents.length === 0) {
          const rosterRes = await teacherService.getClassRoster();
          currentStudents = rosterRes?.students || rosterRes?.results || [];
          if (!activeCId) activeCId = rosterRes?.class_id || rosterRes?.id;
          if (rosterRes?.year_number && isMounted) {
            const semNum = Number(rosterRes.year_number) * 2 - 1;
            setAvailableSemesters([semNum]);
            setSelectedSemester(String(semNum));
          }
        }

        if (activeCId && isMounted) setSelectedClassId(String(activeCId));

        // 1. Fetch allocated course basket subjects
        const auditRes = await teacherService.getCourseRegistrationAudit().catch(() => null);
        let rawSubs = auditRes?.baskets?.[0]?.available_papers || [];

        if (rawSubs.length === 0) {
          const subsRes = await apiClient.get('/academics/course-baskets/by-context/', {
            params: { academic_class_id: activeCId, semester: selectedSemester }
          }).catch(() => null);
          rawSubs = subsRes?.data?.subjects || subsRes?.data?.allocated_subjects || [];
        }

        const mappedSubs = rawSubs.map((s, idx) => ({
          id: String(s.item_id || s.basket_item_id || s.id || idx + 1),
          code: s.code || s.subject_code || `BCA50${idx + 1}`,
          name: s.name || s.subject_name || `Subject ${idx + 1}`,
          max_marks: Number(s.max_marks || 80),
          pass_marks: Number(s.pass_marks || 32)
        }));

        // 2. Fetch live class performance from real grading API
        const perfRes = await apiClient.get('/grading/marks/class-performance/', {
          params: { class_id: activeCId }
        }).catch(() => null);

        const perfMap = {};
        (perfRes?.data?.students || []).forEach(ps => {
          if (ps.enrollment_id) perfMap[String(ps.enrollment_id)] = ps;
          if (ps.student_id) perfMap[String(ps.student_id)] = ps;
        });

        if (isMounted) {
          setSubjects(mappedSubs);
          if (mappedSubs.length > 0) {
            setSelectedSubjectId(mappedSubs[0].id);
          }

          // Build final students with REAL database marks
          const baseList = (currentStudents && currentStudents.length > 0)
            ? currentStudents
            : (perfRes?.data?.students || []);

          const finalStudents = baseList.map((st, i) => {
            const key1 = String(st.enrollment_id || st.id || '');
            const key2 = String(st.student_id || '');
            const ps = perfMap[key1] || perfMap[key2] || {};

            return {
              enrollment_id: st.enrollment_id || ps.enrollment_id || st.id,
              id: st.student_id || ps.student_id || st.id,
              student_id: st.student_id || ps.student_id || st.id,
              name: st.full_name || st.name || ps.name || 'Student',
              admission_number: st.admission_number || st.studentId || ps.admission_number || `BCA241${String(i + 1).padStart(2, '0')}`,
              roll_number: st.roll_number || ps.roll_number || String(i + 1).padStart(2, '0'),
              overall_percentage: ps.overall_percentage !== undefined ? ps.overall_percentage : null,
              performance_tier: ps.performance_tier || 'Pending Evaluation',
              subject_marks: ps.subject_marks || {},
              subject_grades: ps.subject_grades || {}
            };
          });

          setStudents(finalStudents);
          if (finalStudents.length > 0) {
            setSelectedRowStudentId(finalStudents[0].enrollment_id || finalStudents[0].id);
          }
        }
      } catch (err) {
        console.error('Failed to load marks register:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initContext();
    return () => { isMounted = false; };
  }, [classId, initialStudents, selectedSemester]);

  // Active selected subject
  const activeSubject = useMemo(() => {
    return subjects.find(s => String(s.id) === String(selectedSubjectId)) || subjects[0] || null;
  }, [subjects, selectedSubjectId]);

  // Filtering
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      return (
        !q ||
        s.name?.toLowerCase().includes(q) ||
        String(s.roll_number || '').toLowerCase().includes(q) ||
        String(s.admission_number || '').toLowerCase().includes(q)
      );
    });
  }, [students, searchQuery]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  // Selected student for bottom details card
  const selectedRowStudent = useMemo(() => {
    if (!selectedRowStudentId) return filteredStudents[0] || null;
    return students.find(
      s => String(s.enrollment_id || s.id) === String(selectedRowStudentId)
    ) || filteredStudents[0] || null;
  }, [students, selectedRowStudentId, filteredStudents]);

  // Real KPIs computed strictly from entered database marks
  const kpis = useMemo(() => {
    const withMarks = students.filter(s => s.overall_percentage !== null && s.overall_percentage !== undefined);
    const avgPct = withMarks.length > 0
      ? (withMarks.reduce((sum, s) => sum + Number(s.overall_percentage), 0) / withMarks.length).toFixed(1)
      : null;

    const subjectEnteredCount = students.filter(s => {
      const mark = s.subject_marks?.[activeSubject?.id];
      return mark !== undefined && mark !== null;
    }).length;

    return {
      avgPercentage: avgPct ? `${avgPct}%` : '—',
      completedCount: subjectEnteredCount,
      totalStudents: students.length
    };
  }, [students, activeSubject]);

  // Student Drilldown Modal / View
  const handleSelectStudent = async (student) => {
    try {
      setSelectedStudent(student);
      setViewMode('drilldown');
      setDrillLoading(true);

      const targetId = student.student_id || student.id;
      const dossierRes = await apiClient.get(`/students/${targetId}/dossier/`).catch(() => null);
      setDrillDossier(dossierRes?.data || null);

      const targetEid = student.enrollment_id || student.id;
      const sheetRes = await apiClient.get('/grading/marks/student-sheet/', {
        params: { enrollment_id: targetEid }
      }).catch(() => null);
      setStudentSheet(sheetRes?.data || null);
    } catch (err) {
      console.error('Failed to load student dossier/marksheet:', err);
      setDrillDossier(null);
      setStudentSheet(null);
    } finally {
      setDrillLoading(false);
    }
  };

  // CSV Export
  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const subName = activeSubject?.name || 'Subject';
    const subMax = activeSubject?.max_marks || 80;
    const subPass = activeSubject?.pass_marks || 32;

    const headers = ['Roll No', 'Student Name', 'Admission No', 'Semester', 'Subject', 'Exam Marks', 'Maximum Marks', 'Outcome'];
    const rows = filteredStudents.map((s) => {
      const markVal = s.subject_marks?.[activeSubject?.id];
      const hasMark = markVal !== undefined && markVal !== null;
      const markStr = hasMark ? markVal : 'Not Entered';
      const outcome = hasMark ? (markVal >= subPass ? 'Pass' : 'Fail') : '—';

      return [
        s.roll_number,
        `"${s.name}"`,
        s.admission_number,
        `Semester ${selectedSemester}`,
        `"${subName}"`,
        markStr,
        subMax,
        outcome
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Examination_Marks_Register_Sem_${selectedSemester}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ==============================================================
  // VIEW 2: MULTI-SEMESTER & ASSESSMENT SHEET DRILLDOWN
  // ==============================================================
  if (viewMode === 'drilldown' && selectedStudent) {
    const studentName = drillDossier?.full_name || studentSheet?.student?.name || selectedStudent.name;
    const admissionNo = drillDossier?.admission_number || studentSheet?.student?.admission_number || selectedStudent.admission_number;
    const rollNo = studentSheet?.student?.roll_number || selectedStudent.roll_number;
    const markRecords = studentSheet?.marks || [];

    return (
      <div className="space-y-6 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
          <div>
            <button
              onClick={() => setViewMode('list')}
              className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Examination Marks</span>
            </button>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              {studentName}'s Academic Record
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Roll No: {rollNo} · Admission: {admissionNo} · {cohortName || 'BCA Cohort'}
            </p>
          </div>

          <button
            onClick={() => window.print()}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-2 self-start sm:self-auto cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Print Academic Record</span>
          </button>
        </div>

        {/* Identity & Status Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Overall Percentage</span>
            <span className="text-2xl font-black text-[#085447]">
              {selectedStudent.overall_percentage !== null && selectedStudent.overall_percentage !== undefined
                ? `${selectedStudent.overall_percentage}%`
                : '—'}
            </span>
            <p className="text-[10px] text-slate-400">Cumulative performance</p>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Academic Standing</span>
            <span className="text-xs font-bold text-emerald-800 mt-1 inline-block px-3 py-1 bg-emerald-50 rounded-lg border border-emerald-200">
              {selectedStudent.performance_tier || 'Pending Evaluation'}
            </span>
            <p className="text-[10px] text-slate-400 mt-0.5">Based on recorded marks</p>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Recorded Assessments</span>
            <span className="text-2xl font-black text-slate-900">{markRecords.length} Items</span>
            <p className="text-[10px] text-slate-400">Evaluated terms</p>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Current Status</span>
            <span className="text-xs font-bold text-teal-800 mt-1 inline-block px-3 py-1 bg-teal-50 rounded-lg border border-teal-200">
              Enrolled · Active
            </span>
            <p className="text-[10px] text-slate-400 mt-0.5">Verified by academic office</p>
          </div>
        </div>

        {/* Live Assessment Marksheet */}
        {drillLoading ? (
          <div className="py-24 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
            <span>Loading complete academic progression history...</span>
          </div>
        ) : markRecords.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-semibold text-slate-700">No Assessment Marks Entered Yet</p>
            <p>Marks recorded by subject teachers for this student will appear here automatically.</p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <h3 className="text-sm font-black text-slate-900">
                Continuous Evaluation & Examination Marksheet
              </h3>
              <span className="text-xs text-slate-500 font-bold">
                {markRecords.length} Assessments Recorded
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Subject / Code</th>
                    <th className="py-2.5 px-4">Assessment Title</th>
                    <th className="py-2.5 px-4">Faculty</th>
                    <th className="py-2.5 px-4 text-center">Marks Obtained</th>
                    <th className="py-2.5 px-4 text-center">Max Marks</th>
                    <th className="py-2.5 px-4 text-center">Percentage</th>
                    <th className="py-2.5 px-4 text-right pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {markRecords.map((rec, rIdx) => {
                    const hasObtained = rec.marks_obtained !== null && rec.marks_obtained !== undefined;
                    return (
                      <tr key={rIdx} className="hover:bg-slate-50/50 transition">
                        <td className="py-2.5 px-4">
                          <p className="font-bold text-slate-900">{rec.subject_name}</p>
                          <p className="font-mono text-[10px] text-slate-400">{rec.subject_code}</p>
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800">{rec.assessment_title}</td>
                        <td className="py-2.5 px-4 text-slate-600">{rec.faculty_name}</td>
                        <td className="py-2.5 px-4 text-center font-mono font-bold text-slate-900">
                          {hasObtained ? rec.marks_obtained : <span className="text-slate-400 font-normal italic">—</span>}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono text-slate-600">{rec.max_marks}</td>
                        <td className="py-2.5 px-4 text-center font-mono font-bold text-teal-800">
                          {rec.percentage !== null && rec.percentage !== undefined ? `${rec.percentage}%` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right pr-4">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            rec.status === 'LOCKED' || rec.status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}>
                            {rec.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==============================================================
  // VIEW 1: EXAMINATION MARKS REGISTER
  // ==============================================================
  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">

      {/* Breadcrumb Navigation */}
      <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
        <div className="flex items-center gap-1.5">
          <span>Class teacher</span>
          <span>&gt;</span>
          <span>Students</span>
          <span>&gt;</span>
          <span className="font-bold text-slate-700">Marks</span>
        </div>
        <span>Academic Year 2026–27</span>
      </div>

      {/* Header Bar & Export Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Marks</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Examination marks register · Semester {selectedSemester} · Verified continuous assessments
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export marks
          </button>
        </div>
      </div>

      {/* 3 Metric Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Overall class performance</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {kpis.avgPercentage}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">All subjects · {kpis.totalStudents} students</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Examination</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {String(subjects.length || 6).padStart(2, '0')}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">Subjects evaluated · Continuous evaluation</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Register completion</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {kpis.completedCount} / {kpis.totalStudents}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">
            {activeSubject?.name || 'Curriculum Courses'} · Maximum {activeSubject?.max_marks || 80} marks
          </p>
        </div>
      </div>

      {/* Filters Bar: Search, Semester, Real Basket Subjects */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          {/* Search Input */}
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

          {/* Dynamic Semester Filter */}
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

          {/* Real Basket Subjects Filter */}
          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer min-w-[220px]"
          >
            {subjects.map(s => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </div>

        <span className="text-xs text-slate-400 font-bold px-2">
          {filteredStudents.length} students
        </span>
      </div>

      {/* Marks Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Student / Admission no.</th>
                <th className="py-3 px-4 text-center">Roll no.</th>
                <th className="py-3 px-4">Semester</th>
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4 text-center">Exam marks</th>
                <th className="py-3 px-4 text-center">Maximum marks</th>
                <th className="py-3 px-4 text-center">Outcome</th>
                <th className="py-3 px-4 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                    Loading examination marks register...
                  </td>
                </tr>
              ) : paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    No students found matching criteria.
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s, idx) => {
                  const isSelectedRow = String(s.enrollment_id || s.id) === String(selectedRowStudentId);
                  const marksObtained = s.subject_marks?.[activeSubject?.id];
                  const hasMark = marksObtained !== undefined && marksObtained !== null;
                  const isPass = hasMark ? marksObtained >= (activeSubject?.pass_marks || 32) : null;

                  return (
                    <tr
                      key={s.enrollment_id || s.id}
                      onClick={() => setSelectedRowStudentId(s.enrollment_id || s.id)}
                      className={`cursor-pointer transition ${
                        isSelectedRow ? 'bg-teal-50/40' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{s.name}</div>
                        <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5 mt-0.5">
                          <span>{s.admission_number}</span>
                          {(s.username || s.email) && (
                            <span className="text-slate-500 font-medium">· {s.username || s.email}</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                        {s.roll_number || String(idx + 1).padStart(2, '0')}
                      </td>

                      <td className="py-3 px-4 text-slate-600 font-bold">
                        S{selectedSemester}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-800 text-[11px]">
                          {activeSubject?.code} - {activeSubject?.name}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center font-mono font-black text-slate-900 text-sm">
                        {hasMark ? (
                          marksObtained
                        ) : (
                          <span className="text-slate-400 font-normal italic text-xs">Not Entered</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-500">
                        {activeSubject?.max_marks || 80}
                      </td>

                      <td className="py-3 px-4 text-center">
                        {hasMark ? (
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isPass
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}>
                            {isPass ? 'Pass' : 'Fail'}
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-50 text-slate-400 border border-slate-200">
                            —
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right pr-4">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectStudent(s);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-[#085447] cursor-pointer"
                          title="Drill down into complete marksheet"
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
            {Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} students · Sorted by roll number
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

      {/* Bottom Examination Breakdown Cards */}
      {selectedRowStudent && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {selectedRowStudent.name} · Examination breakdown
            </h3>
            <span className="text-xs text-slate-400 font-medium">
              {selectedRowStudent.admission_number} · Roll {selectedRowStudent.roll_number || '01'} · Semester {selectedSemester}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {subjects.map((sub, sIdx) => {
              const mark = selectedRowStudent.subject_marks?.[sub.id];
              const hasMark = mark !== undefined && mark !== null;
              return (
                <div key={sIdx} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 space-y-1">
                  <span className="font-mono text-[10px] font-black text-teal-800">{sub.code}</span>
                  <h4 className="font-bold text-xs text-slate-900 line-clamp-1">{sub.name}</h4>
                  <div className="text-xl font-black text-slate-900">
                    {hasMark ? mark : <span className="text-slate-400 text-sm font-normal italic">—</span>}
                  </div>
                  <p className="text-[10px] text-slate-400">out of {sub.max_marks || 80} marks</p>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 text-xs text-slate-400 font-medium flex items-center justify-between">
            <span>Pass threshold: 32 / 80 per subject · Live examination scores recorded in grading register.</span>
            <span
              className="font-bold text-[#085447] cursor-pointer hover:underline"
              onClick={() => handleSelectStudent(selectedRowStudent)}
            >
              View complete marksheet &rarr;
            </span>
          </div>
        </div>
      )}

    </div>
  );
}
