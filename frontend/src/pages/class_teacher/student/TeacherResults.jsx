import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Download,
  ChevronRight,
  Loader2,
  Printer,
  Check,
  Award
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';
import MarksResultSheet from '../../../components/marks/MarksResultSheet';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaMarksSheet from '../../pg/mba/class-teacher/MbaMarksSheet';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaSemesterMemorandum from '../../pg/mca/class-teacher/McaSemesterMemorandum';

export default function TeacherResults({ classId, initialStudents = [], initialSemester = '', onBack }) {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'drilldown'
  const [selectedClassId, setSelectedClassId] = useState(classId || '');
  const [selectedSemester, setSelectedSemester] = useState(initialSemester ? String(initialSemester) : '');
  const [availableSemesters, setAvailableSemesters] = useState(initialSemester ? [Number(initialSemester)] : []);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState(initialStudents || []);
  const [loading, setLoading] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');

  // Selected Student for Drilldown / Summary
  const [selectedRowStudentId, setSelectedRowStudentId] = useState(null);
  const [classNameLabel, setClassNameLabel] = useState('');

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Drilldown State
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [drillDossier, setDrillDossier] = useState(null);
  const [drillLoading, setDrillLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const initData = async () => {
      try {
        setLoading(true);
        let currStudents = initialStudents;
        let cId = classId || selectedClassId;
        let resolvedSem = selectedSemester;

        const rosterRes = await teacherService.getClassRoster(
          resolvedSem ? { semester: resolvedSem } : {}
        );
        if (!currStudents || currStudents.length === 0) {
          currStudents = rosterRes?.students || rosterRes?.results || [];
        }
        if (rosterRes?.class_id) cId = rosterRes.class_id;
        if (rosterRes?.class_name && isMounted) {
          setClassNameLabel(rosterRes.class_name);
        }
        if (isMounted) {
          const semList =
            Array.isArray(rosterRes?.enabled_semesters) && rosterRes.enabled_semesters.length > 0
              ? rosterRes.enabled_semesters.map(Number)
              : Array.isArray(rosterRes?.semesters_available) && rosterRes.semesters_available.length > 0
              ? rosterRes.semesters_available.map(Number)
              : rosterRes?.active_semester
              ? [Number(rosterRes.active_semester)]
              : rosterRes?.year_number
              ? [Number(rosterRes.year_number) * 2 - 1, Number(rosterRes.year_number) * 2]
              : [];
          if (semList.length > 0) {
            setAvailableSemesters(semList);
            if (!resolvedSem || !semList.includes(Number(resolvedSem))) {
              resolvedSem = String(rosterRes?.active_semester || semList[0]);
              setSelectedSemester(resolvedSem);
            }
          }
        }
        if (cId && isMounted) setSelectedClassId(String(cId));

        const [auditRes, perfRes] = await Promise.all([
          teacherService.getCourseRegistrationAudit(resolvedSem ? { semester: resolvedSem } : {}).catch(() => null),
          apiClient.get('/grading/marks/class-performance/', {
            params: {
              class_id: cId || undefined,
              semester: resolvedSem || undefined,
            }
          }).catch(() => null),
        ]);

        let rawSubs = auditRes?.baskets?.[0]?.available_papers || [];
        if (rawSubs.length === 0 && cId) {
          const subsRes = await apiClient.get('/academics/course-baskets/by-context/', {
            params: { academic_class_id: cId, semester: resolvedSem || selectedSemester }
          }).catch(() => null);
          rawSubs = subsRes?.data?.subjects || subsRes?.data?.allocated_subjects || [];
        }

        const mappedSubs = rawSubs.map((s, idx) => ({
          id: String(s.subject_id || s.item_id || s.basket_item_id || s.id || idx + 1),
          code: s.code || s.subject_code || `COURSE-${idx + 1}`,
          name: s.name || s.subject_name || `Subject ${idx + 1}`,
          credits: Number(s.credits || 4),
          max_marks: Number(s.max_marks || (Number(s.credits || 4) * 20)),
        }));

        const perfMap = {};
        (perfRes?.data?.students || []).forEach(ps => {
          if (ps.enrollment_id) perfMap[String(ps.enrollment_id)] = ps;
          if (ps.student_id) perfMap[String(ps.student_id)] = ps;
        });

        if (isMounted) {
          if (perfRes?.data?.class_name) {
            setClassNameLabel(perfRes.data.class_name);
          }
          setSubjects(mappedSubs);

          const baseList = (currStudents && currStudents.length > 0)
            ? currStudents
            : (perfRes?.data?.students || []);

          const finalStudents = baseList.map((st, i) => {
            const ps = perfMap[String(st.enrollment_id || st.id || '')] || perfMap[String(st.student_id || '')] || {};
            const pct = ps.overall_percentage !== undefined ? ps.overall_percentage : null;
            const tier = ps.performance_tier || 'Pending Evaluation';
            const subjMarks = ps.subject_marks || {};
            const subjGrades = ps.subject_grades || {};
            const subjectResults = mappedSubs.map((sub) => ({
              id: sub.id,
              code: sub.code,
              name: sub.name,
              credits: sub.credits,
              max_marks: sub.max_marks,
              marks: subjMarks[sub.id] !== undefined ? subjMarks[sub.id] : null,
              grade: subjGrades[sub.id] || 'Pending',
            }));
            const evaluatedCount = subjectResults.filter((sr) => sr.marks !== null).length;

            return {
              enrollment_id: st.enrollment_id || ps.enrollment_id || st.id,
              id: st.student_id || ps.student_id || st.id,
              student_id: st.student_id || ps.student_id || st.id,
              name: st.full_name || st.name || ps.name || 'Student',
              admission_number: st.admission_number || st.studentId || ps.admission_number || '—',
              roll_number: st.roll_number || ps.roll_number || String(i + 1).padStart(2, '0'),
              overall_percentage: pct,
              internal_average: ps.internal_average !== undefined ? ps.internal_average : null,
              evaluated_count: evaluatedCount,
              outcome: evaluatedCount === 0 ? 'Pending' : tier,
              subject_results: subjectResults,
            };
          });

          setStudents(finalStudents);
          if (finalStudents.length > 0) {
            setSelectedRowStudentId(finalStudents[0].enrollment_id || finalStudents[0].id);
          }
        }
      } catch (err) {
        console.error('Failed to load results:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initData();
    return () => { isMounted = false; };
  }, [classId, initialStudents, selectedSemester]);

  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const q = searchQuery.toLowerCase().trim();
      const matchQ = !q || s.name?.toLowerCase().includes(q) || String(s.roll_number).includes(q) || String(s.admission_number).toLowerCase().includes(q);
      const matchOutcome =
        outcomeFilter === 'ALL' ||
        (outcomeFilter === 'PASS'
          ? ['Pass', 'First Class', 'Distinction'].includes(s.outcome)
          : s.outcome === 'Needs Attention' || s.outcome === 'Pending');
      return matchQ && matchOutcome;
    });
  }, [students, searchQuery, outcomeFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const selectedRowStudent = useMemo(() => {
    if (!selectedRowStudentId) return filteredStudents[0] || null;
    return students.find(s => String(s.enrollment_id || s.id) === String(selectedRowStudentId)) || filteredStudents[0] || null;
  }, [students, selectedRowStudentId, filteredStudents]);

  const handleSelectStudent = async (student) => {
    try {
      setSelectedStudent(student);
      setViewMode('drilldown');
      setDrillLoading(true);
      const res = await apiClient.get(`/students/${student.student_id || student.id}/dossier/`).catch(() => null);
      setDrillDossier(res?.data || null);
    } catch (err) {
      setDrillDossier(null);
    } finally {
      setDrillLoading(false);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = ['Roll No', 'Student Name', 'Admission No', 'Semester', 'Evaluated Courses', 'Overall %', 'Internal Avg', 'Standing'];
    const rows = filteredStudents.map(s => [
      s.roll_number,
      `"${s.name}"`,
      s.admission_number,
      `Semester ${selectedSemester}`,
      s.evaluated_count ?? 0,
      s.overall_percentage !== null ? `${s.overall_percentage}%` : 'Pending',
      s.internal_average !== null ? s.internal_average : 'Pending',
      s.outcome
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csvContent);
    link.download = `Semester_${selectedSemester}_Results.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ==============================================================
  // VIEW 2: DRILLDOWN (LIVE FYUGP RESULT SHEET)
  // ==============================================================
  if (viewMode === 'drilldown' && selectedStudent) {
    const studentName = drillDossier?.full_name || selectedStudent.name;
    const targetStuId =
      selectedStudent.student_id ||
      selectedStudent.id ||
      selectedStudent.admission_number;
    const isMbaPg = isMbaPgContext({
      user,
      contextData: {
        academic_level:
          drillDossier?.academic_level ||
          selectedStudent?.academic_level ||
          user?.academic_level,
        department_code:
          drillDossier?.department_code ||
          selectedStudent?.department_code ||
          (/\bMBA\b/i.test(classNameLabel || '') ? 'MBA' : user?.department_code),
        department_name:
          drillDossier?.department_name ||
          selectedStudent?.department_name ||
          classNameLabel ||
          user?.department_name,
      },
    });

    const isMcaPg = isMcaPgContext({
      user,
      contextData: {
        academic_level:
          drillDossier?.academic_level ||
          selectedStudent?.academic_level ||
          user?.academic_level,
        department_code:
          drillDossier?.department_code ||
          selectedStudent?.department_code ||
          (/\bMCA\b/i.test(classNameLabel || '') ? 'MCA' : user?.department_code),
        department_name:
          drillDossier?.department_name ||
          selectedStudent?.department_name ||
          classNameLabel ||
          user?.department_name,
      },
    });

    return (
      <div className="space-y-6 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
          <div>
            <button
              onClick={() => setViewMode('list')}
              className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Results Register</span>
            </button>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              {studentName}'s{' '}
              {isMbaPg
                ? 'PG MBA Result Sheet'
                : isMcaPg
                ? 'PG MCA Semester Grade Memorandum'
                : 'Complete FYUGP Result Sheet'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Roll No: {selectedStudent.roll_number} · Admission: {selectedStudent.admission_number}
              {classNameLabel ? ` · ${classNameLabel}` : ''}
            </p>
          </div>

          <button
            onClick={() => window.print()}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold shadow-xs flex items-center gap-2 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" /> Print Official Grade Card
          </button>
        </div>

        {drillLoading && (
          <div className="py-3 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
            <span>Syncing student profile...</span>
          </div>
        )}

        {isMbaPg ? (
          <MbaMarksSheet
            studentId={targetStuId}
            initialSemester={selectedSemester || 'ALL'}
            title={`${studentName}'s PG MBA 4-Semester Marks Sheet`}
          />
        ) : isMcaPg ? (
          <McaSemesterMemorandum
            studentId={targetStuId}
            initialSemester={selectedSemester || 1}
          />
        ) : (
          <MarksResultSheet
            studentId={targetStuId}
            initialSemester={selectedSemester || 'ALL'}
            initialSubjectId="ALL"
            allowSubjectFilter={true}
            allowAllSemesters={true}
            title="Official FYUGP Result Sheet (CCA & ESE)"
          />
        )}
      </div>
    );
  }

  // ==============================================================
  // VIEW 1: RESULTS REGISTER
  // ==============================================================
  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
      {/* Breadcrumb Navigation with Clickable Students Link */}
      <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
        <div className="flex items-center gap-1.5">
          <span className="hover:text-slate-600 cursor-pointer" onClick={onBack}>Class teacher</span>
          <span>&gt;</span>
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="hover:text-slate-800 font-semibold cursor-pointer underline-offset-2 hover:underline"
            >
              Students
            </button>
          ) : (
            <span>Students</span>
          )}
          <span>&gt;</span>
          <span className="font-bold text-slate-700">Results</span>
        </div>
        <span>Semester {selectedSemester}</span>
      </div>

      {/* Header Bar & Actions with Dedicated Back Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:text-slate-900 transition shadow-2xs cursor-pointer"
              title="Back to Students Directory"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Results</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Published semester results for the assigned Semester {selectedSemester} batch · Current cohort: {students.length} students
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to students
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export results
          </button>
        </div>
      </div>

      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Semester {selectedSemester} results</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {students.some((s) => s.evaluated_count > 0) ? 'Active' : 'Pending'}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">{classNameLabel || `Semester ${selectedSemester}`}</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Selected student score</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 leading-none">
              {selectedRowStudent?.overall_percentage !== null && selectedRowStudent?.overall_percentage !== undefined
                ? `${selectedRowStudent.overall_percentage}%`
                : '—'}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">
            {selectedRowStudent?.name || 'Student'} · {selectedRowStudent?.outcome || 'Pending'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Selected internal avg</span>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-700 leading-none">
              {selectedRowStudent?.internal_average !== null && selectedRowStudent?.internal_average !== undefined
                ? `${selectedRowStudent.internal_average} / 20`
                : '—'}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">Live grading register average</p>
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
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All outcomes</option>
            <option value="PASS">Pass Only</option>
            <option value="FAIL">Backlogs Only</option>
          </select>
        </div>

        <span className="text-xs text-slate-400 font-bold px-2">{filteredStudents.length} students</span>
      </div>

      {/* Results Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Student / Admission no.</th>
                <th className="py-3 px-4 text-center">Roll no.</th>
                <th className="py-3 px-4">Semester</th>
                <th className="py-3 px-4 text-center">Evaluated Courses</th>
                <th className="py-3 px-4 text-center">Internal Avg</th>
                <th className="py-3 px-4 text-center">Overall %</th>
                <th className="py-3 px-4 text-center">Academic Standing</th>
                <th className="py-3 px-4 text-right pr-4">Result Sheet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                    Loading semester results...
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s) => {
                  const isSelected = String(s.enrollment_id || s.id) === String(selectedRowStudentId);
                  const isPass = ['Pass', 'First Class', 'Distinction'].includes(s.outcome);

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
                      <td className="py-3 px-4 text-slate-600 font-bold">Sem {selectedSemester}</td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-800">{s.evaluated_count ?? 0}</td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-[#085447]">
                        {s.internal_average !== null ? `${s.internal_average} / 20` : '—'}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                        {s.overall_percentage !== null ? `${s.overall_percentage}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          isPass
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : s.outcome === 'Pending'
                            ? 'bg-slate-50 text-slate-500 border border-slate-200'
                            : 'bg-rose-50 text-rose-800 border border-rose-200'
                        }`}>
                          {s.outcome}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right pr-4">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleSelectStudent(s); }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] text-[11px] font-bold border border-teal-200 cursor-pointer"
                          title="View FYUGP Result Sheet"
                        >
                          <span>View Result</span>
                          <ChevronRight className="w-3.5 h-3.5" />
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

      {/* Bottom Subject Results Breakdown */}
      {selectedRowStudent && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {selectedRowStudent.name} · Semester {selectedSemester} subject results
            </h3>
            <span className="text-xs text-slate-400 font-medium">
              {selectedRowStudent.admission_number} · Roll {selectedRowStudent.roll_number}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {(selectedRowStudent.subject_results || []).map((sub, sIdx) => (
              <div key={sIdx} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 space-y-1">
                <span className="font-mono text-[10px] font-black text-teal-800">{sub.code} · {sub.credits} credits</span>
                <h4 className="font-bold text-xs text-slate-900 line-clamp-1">{sub.name}</h4>
                <div className="text-xl font-black text-slate-900">
                  {sub.marks !== null ? `${sub.marks}/${sub.max_marks}` : '—'}
                </div>
                <p className="text-[10px] text-slate-400">{sub.grade}</p>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between">
            <span>
              Standing: {selectedRowStudent.outcome}
              {selectedRowStudent.overall_percentage !== null ? ` · Overall ${selectedRowStudent.overall_percentage}%` : ''}
            </span>
            <span className="font-bold text-[#085447] cursor-pointer hover:underline" onClick={() => handleSelectStudent(selectedRowStudent)}>
              View complete FYUGP result sheet &rarr;
            </span>
          </div>
        </div>
      )}
    </div>
  );
}