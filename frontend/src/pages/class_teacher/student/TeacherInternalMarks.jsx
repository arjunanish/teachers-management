import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Download,
  ChevronRight,
  Loader2,
  Printer,
  Check,
  AlertCircle,
  BookOpen
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function TeacherInternalMarks({ classId, initialStudents = [], initialSemester = '5', onBack }) {
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'drilldown'
  const [selectedClassId, setSelectedClassId] = useState(classId || '');
  const [selectedSemester, setSelectedSemester] = useState(initialSemester || '5');
  const [availableSemesters, setAvailableSemesters] = useState([Number(initialSemester) || 5]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState(initialStudents || []);
  const [loading, setLoading] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');
  const [selectedGradeFilter, setSelectedGradeFilter] = useState('ALL');

  // Selected Student for Bottom Card
  const [selectedRowStudentId, setSelectedRowStudentId] = useState(null);

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Drilldown State
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [drillDossier, setDrillDossier] = useState(null);
  const [studentSheet, setStudentSheet] = useState(null);
  const [drillLoading, setDrillLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const initData = async () => {
      try {
        setLoading(true);
        let currStudents = initialStudents;
        let cId = classId || selectedClassId;

        if (!currStudents || currStudents.length === 0) {
          const rosterRes = await teacherService.getClassRoster();
          currStudents = rosterRes?.students || rosterRes?.results || [];
          if (!cId) cId = rosterRes?.class_id || rosterRes?.id;
          if (rosterRes?.year_number && isMounted) {
            const sem = Number(rosterRes.year_number) * 2 - 1;
            setAvailableSemesters([sem]);
            setSelectedSemester(String(sem));
          }
        }
        if (cId && isMounted) setSelectedClassId(String(cId));

        // 1. Fetch subjects allocated in College Basket
        const auditRes = await teacherService.getCourseRegistrationAudit().catch(() => null);
        let rawSubs = auditRes?.baskets?.[0]?.available_papers || [];

        if (rawSubs.length === 0) {
          const subsRes = await apiClient.get('/academics/course-baskets/by-context/', {
            params: { academic_class_id: cId, semester: selectedSemester }
          }).catch(() => null);
          rawSubs = subsRes?.data?.subjects || subsRes?.data?.allocated_subjects || [];
        }

        const mappedSubs = rawSubs.map((s, idx) => ({
          id: String(s.item_id || s.basket_item_id || s.id || idx + 1),
          code: s.code || s.subject_code || `BCA50${idx + 1}`,
          name: s.name || s.subject_name || `Subject Course ${idx + 1}`
        }));

        // 2. Fetch live performance & internal marks from backend
        const perfRes = await apiClient.get('/grading/marks/class-performance/', {
          params: { class_id: cId }
        }).catch(() => null);

        const perfMap = {};
        (perfRes?.data?.students || []).forEach(ps => {
          if (ps.enrollment_id) perfMap[String(ps.enrollment_id)] = ps;
          if (ps.student_id) perfMap[String(ps.student_id)] = ps;
        });

        if (isMounted) {
          setSubjects(mappedSubs);
          if (mappedSubs.length > 0) setSelectedSubjectId(mappedSubs[0].id);

          const baseList = (currStudents && currStudents.length > 0)
            ? currStudents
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
              internal_score: ps.internal_score !== undefined ? ps.internal_score : null,
              internal_status: ps.internal_status || 'Pending',
              subject_internals: ps.subject_internals || {}
            };
          });

          setStudents(finalStudents);
          if (finalStudents.length > 0) {
            setSelectedRowStudentId(finalStudents[0].enrollment_id || finalStudents[0].id);
          }
        }
      } catch (err) {
        console.error('Failed to load internals:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initData();
    return () => { isMounted = false; };
  }, [classId, initialStudents, selectedSemester]);

  const activeSubject = useMemo(() => {
    return subjects.find(s => String(s.id) === String(selectedSubjectId)) || subjects[0] || null;
  }, [subjects, selectedSubjectId]);

  // Helper to compute grade from total internal mark out of 20
  const computeGrade = (total) => {
    if (total === null || total === undefined) return null;
    if (total >= 18) return 'A+';
    if (total >= 16) return 'A';
    if (total >= 14) return 'B';
    if (total >= 10) return 'C';
    return 'F';
  };

  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const q = searchQuery.toLowerCase().trim();
      const matchQ = !q || s.name?.toLowerCase().includes(q) || String(s.roll_number).includes(q) || String(s.admission_number).toLowerCase().includes(q);

      const curRec = s.subject_internals?.[activeSubject?.id];
      const curGrade = computeGrade(curRec?.total);
      const matchGrade = selectedGradeFilter === 'ALL' || (curGrade && curGrade === selectedGradeFilter);

      return matchQ && matchGrade;
    });
  }, [students, searchQuery, selectedGradeFilter, activeSubject]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const selectedRowStudent = useMemo(() => {
    if (!selectedRowStudentId) return filteredStudents[0] || null;
    return students.find(s => String(s.enrollment_id || s.id) === String(selectedRowStudentId)) || filteredStudents[0] || null;
  }, [students, selectedRowStudentId, filteredStudents]);

  // Real KPIs
  const kpis = useMemo(() => {
    const activeInternals = students.map(s => s.subject_internals?.[activeSubject?.id]?.total).filter(t => t !== null && t !== undefined);
    const avgScore = activeInternals.length > 0
      ? (activeInternals.reduce((a, b) => a + Number(b), 0) / activeInternals.length).toFixed(1)
      : null;

    const eligibleCount = students.filter(s => s.internal_status === 'Eligible').length;

    // Selected student across all subjects
    let selStudentTotal = null;
    let selStudentMax = 0;
    if (selectedRowStudent) {
      let sum = 0;
      let count = 0;
      subjects.forEach(sub => {
        const val = selectedRowStudent.subject_internals?.[sub.id]?.total;
        if (val !== null && val !== undefined) {
          sum += Number(val);
          count += 1;
        }
      });
      if (count > 0) {
        selStudentTotal = sum;
        selStudentMax = count * 20;
      }
    }

    return {
      eligibleCount,
      avgScore: avgScore ? `${avgScore} / 20` : '—',
      selStudentTotal: selStudentTotal !== null ? `${selStudentTotal} / ${selStudentMax}` : '—'
    };
  }, [students, activeSubject, selectedRowStudent, subjects]);

  const handleSelectStudent = async (student) => {
    try {
      setSelectedStudent(student);
      setViewMode('drilldown');
      setDrillLoading(true);

      const targetId = student.student_id || student.id;
      const res = await apiClient.get(`/students/${targetId}/dossier/`).catch(() => null);
      setDrillDossier(res?.data || null);

      const targetEid = student.enrollment_id || student.id;
      const sheetRes = await apiClient.get('/grading/marks/student-sheet/', {
        params: { enrollment_id: targetEid }
      }).catch(() => null);
      setStudentSheet(sheetRes?.data || null);
    } catch (err) {
      setDrillDossier(null);
      setStudentSheet(null);
    } finally {
      setDrillLoading(false);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const subName = activeSubject?.name || 'Subject';
    const headers = ['Roll No', 'Student Name', 'Admission No', 'Semester', 'Subject', 'Assignment / 10', 'Internal Test / 10', 'Total / 20', 'Grade'];
    const rows = filteredStudents.map(s => {
      const record = s.subject_internals?.[activeSubject?.id];
      const hasRecord = record && record.total !== null && record.total !== undefined;
      const grade = computeGrade(record?.total) || '—';

      return [
        s.roll_number,
        `"${s.name}"`,
        s.admission_number,
        `Semester ${selectedSemester}`,
        `"${subName}"`,
        record?.assignment !== null && record?.assignment !== undefined ? record.assignment : '—',
        record?.test !== null && record?.test !== undefined ? record.test : '—',
        hasRecord ? record.total : 'Not Entered',
        grade
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csvContent);
    link.download = `Internal_Marks_Semester_${selectedSemester}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ==============================================================
  // VIEW 2: DRILLDOWN
  // ==============================================================
  if (viewMode === 'drilldown' && selectedStudent) {
    const studentName = drillDossier?.full_name || studentSheet?.student?.name || selectedStudent.name;
    const admissionNo = drillDossier?.admission_number || studentSheet?.student?.admission_number || selectedStudent.admission_number;
    const markRecords = (studentSheet?.marks || []).filter(m =>
      ['INTERNAL', 'CLASS_TEST', 'ASSIGNMENT'].includes(m.assessment_type)
    );

    return (
      <div className="space-y-6 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
          <div>
            <button
              onClick={() => setViewMode('list')}
              className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Internal Marks Register</span>
            </button>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              {studentName}'s Continuous Internal Evaluation Breakdown
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Roll No: {selectedStudent.roll_number} · Admission: {admissionNo} · Complete internal split-up out of 20
            </p>
          </div>

          <button
            onClick={() => window.print()}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold shadow-xs flex items-center gap-2 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" /> Print Record
          </button>
        </div>

        {drillLoading ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-2">
            <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
            <span className="text-xs font-bold text-slate-500">Loading student internal dossier...</span>
          </div>
        ) : markRecords.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-semibold text-slate-700">No Internal Assessments Recorded</p>
            <p>Component marks (assignments, tests, and seminar evaluations) will appear here once saved.</p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">
                Semester {selectedSemester} Internal Assessment Records
              </h3>
              <span className="text-xs font-bold text-[#085447]">Verified Continuous Assessments</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4">Assessment Title</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-center">Marks Obtained</th>
                    <th className="py-2.5 px-4 text-center">Max Marks</th>
                    <th className="py-2.5 px-4 text-right pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {markRecords.map((c, cIdx) => (
                    <tr key={cIdx} className="hover:bg-slate-50/50 transition">
                      <td className="py-2.5 px-4">
                        <p className="font-bold text-slate-900">{c.subject_name}</p>
                        <p className="font-mono text-[10px] text-slate-400">{c.subject_code}</p>
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-800">{c.assessment_title}</td>
                      <td className="py-2.5 px-4 text-slate-600">{c.assessment_type}</td>
                      <td className="py-2.5 px-4 text-center font-mono font-bold text-slate-900">
                        {c.marks_obtained !== null && c.marks_obtained !== undefined ? c.marks_obtained : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-slate-600">{c.max_marks}</td>
                      <td className="py-2.5 px-4 text-right pr-4">
                        <span className="font-bold text-emerald-700">{c.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==============================================================
  // VIEW 1: INTERNAL MARKS REGISTER
  // ==============================================================
  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
      <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
        <div className="flex items-center gap-1.5">
          <span>Class teacher</span>
          <span>&gt;</span>
          <span>Students</span>
          <span>&gt;</span>
          <span className="font-bold text-slate-700">Internal marks</span>
        </div>
        <span>Academic Year 2026–27</span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Internal Marks</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Continuous Internal Evaluation (CIE) register · Semester {selectedSemester} · Maximum 20 marks
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export internals
          </button>
        </div>
      </div>

      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Class internal threshold</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {kpis.eligibleCount} / {students.length}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">Students eligible (≥ 8/20 benchmark)</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Class average score</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {kpis.avgScore}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">{activeSubject?.name || 'All Subjects'} · Continuous verified</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Selected student total</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {kpis.selStudentTotal}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">{selectedRowStudent?.name || 'Student'} · Across evaluated subjects</p>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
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

          <select
            value={selectedSemester}
            onChange={(e) => { setSelectedSemester(e.target.value); setCurrentPage(1); }}
            className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#085447] outline-none cursor-pointer"
          >
            {availableSemesters.map(s => (
              <option key={s} value={s}>Semester {s}</option>
            ))}
          </select>

          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer min-w-[220px]"
          >
            {subjects.map(s => (
              <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
            ))}
          </select>

          <select
            value={selectedGradeFilter}
            onChange={(e) => setSelectedGradeFilter(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All grades</option>
            <option value="A+">Grade A+</option>
            <option value="A">Grade A</option>
            <option value="B">Grade B</option>
            <option value="C">Grade C</option>
          </select>
        </div>

        <span className="text-xs text-slate-400 font-bold px-2">{filteredStudents.length} students</span>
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
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4 text-center">Assignment / 10</th>
                <th className="py-3 px-4 text-center">Internal test / 10</th>
                <th className="py-3 px-4 text-center">Total / 20</th>
                <th className="py-3 px-4 text-center">Grade</th>
                <th className="py-3 px-4 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                    Loading internal marks...
                  </td>
                </tr>
              ) : paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No students found matching criteria.
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s) => {
                  const isSelected = String(s.enrollment_id || s.id) === String(selectedRowStudentId);
                  const record = s.subject_internals?.[activeSubject?.id];
                  const hasRecord = record && record.total !== null && record.total !== undefined;
                  const grade = computeGrade(record?.total);

                  return (
                    <tr
                      key={s.enrollment_id || s.id}
                      onClick={() => setSelectedRowStudentId(s.enrollment_id || s.id)}
                      className={`cursor-pointer transition ${isSelected ? 'bg-teal-50/40' : 'hover:bg-slate-50/60'}`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{s.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{s.admission_number}</div>
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">{s.roll_number}</td>
                      <td className="py-3 px-4 text-slate-600 font-bold">S{selectedSemester}</td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-800 text-[11px]">{activeSubject?.code} · {activeSubject?.name}</div>
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                        {record?.assignment !== null && record?.assignment !== undefined ? (
                          record.assignment
                        ) : (
                          <span className="text-slate-400 font-normal italic">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                        {record?.test !== null && record?.test !== undefined ? (
                          record.test
                        ) : (
                          <span className="text-slate-400 font-normal italic">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-black text-slate-900">
                        {hasRecord ? (
                          `${record.total} / 20`
                        ) : (
                          <span className="text-slate-400 font-normal italic text-xs">Not Entered</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {grade ? (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            grade === 'A+' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' :
                            grade === 'A' ? 'bg-teal-50 text-teal-800 border border-teal-200' :
                            grade === 'B' ? 'bg-blue-50 text-blue-800 border border-blue-200' :
                            'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}>
                            {grade}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right pr-4">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleSelectStudent(s); }}
                          className="p-1 text-slate-400 hover:text-[#085447] cursor-pointer"
                          title="View internal breakdown"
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
          <span>Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} students</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <div className="flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => (
                <button
                  key={p}
                  onClick={() => setCurrentPage(p)}
                  className={`w-7 h-7 rounded-lg font-bold cursor-pointer ${currentPage === p ? 'bg-[#085447] text-white' : 'hover:bg-slate-100'}`}
                >
                  {p}
                </button>
              ))}
            </div>
            <button
              onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Breakdown Cards */}
      {selectedRowStudent && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {selectedRowStudent.name} · Subject-wise internal totals
            </h3>
            <span className="text-xs text-slate-400 font-medium">
              {selectedRowStudent.admission_number} · Roll {selectedRowStudent.roll_number} · Semester {selectedSemester}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {subjects.map((sub, sIdx) => {
              const rec = selectedRowStudent.subject_internals?.[sub.id];
              const hasRec = rec && rec.total !== null && rec.total !== undefined;
              return (
                <div key={sIdx} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 space-y-1">
                  <span className="font-mono text-[10px] font-black text-teal-800">{sub.code} · {sub.name}</span>
                  <p className="text-[10px] text-slate-400">
                    Assignment {rec?.assignment !== null && rec?.assignment !== undefined ? rec.assignment : '—'}/10 · Test {rec?.test !== null && rec?.test !== undefined ? rec.test : '—'}/10
                  </p>
                  <div className="text-xl font-black text-slate-900">
                    {hasRec ? `${rec.total} / 20` : <span className="text-slate-400 text-sm font-normal italic">—</span>}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between">
            <span>Internal grading: A+ 18–20 · A 16–17 · B 14–15 · C 10–13 · F 0–9. Maximum 20 marks per subject.</span>
            <span className="font-bold text-[#085447] cursor-pointer hover:underline" onClick={() => handleSelectStudent(selectedRowStudent)}>
              View full internal breakdown &rarr;
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
