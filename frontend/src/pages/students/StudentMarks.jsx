import React, { useState, useEffect, useMemo } from 'react';
import { Download, Info, BookOpen, AlertCircle, FileSpreadsheet, Award } from 'lucide-react';
import studentService from '../../api/studentService';
import { useAuth } from '../../context/AuthContext';
import MarksResultSheet from '../../components/marks/MarksResultSheet';
import InternalMarksDetailSheet from '../../components/marks/InternalMarksDetailSheet';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import MbaMarksSheet from '../pg/mba/student/MbaMarksSheet';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import McaSemesterMemorandum from '../pg/mca/student/McaSemesterMemorandum';

const StudentMarks = () => {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('RESULTS'); // 'INTERNAL' | 'RESULTS'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marksData, setMarksData] = useState(null);
  const [selectedSem, setSelectedSem] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchStudentMarks = async () => {
      try {
        setLoading(true);
        setError('');
        const data = await studentService.getMarks();
        if (!isMounted) return;
        setMarksData(data);
        if (data?.current_semester) {
          setSelectedSem(data.current_semester);
        }
      } catch (err) {
        if (!isMounted) return;
        setError(err.response?.data?.detail || 'Unable to load marks statement.');
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchStudentMarks();
    return () => {
      isMounted = false;
    };
  }, []);

  const student = marksData?.student || {};
  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: student?.academic_level || user?.academic_level,
          department_code: student?.department_code || user?.department_code,
          department_name: student?.department_name || user?.department_name,
        },
      }),
    [user, student]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: student?.academic_level || user?.academic_level,
          department_code: student?.department_code || user?.department_code,
          department_name: student?.department_name || user?.department_name,
        },
      }),
    [user, student]
  );
  const summary = marksData?.summary || {};
  const semesterStatements = marksData?.semester_statements || [];
  const semestersDetail = marksData?.semesters || [];

  const activeSemDetail = useMemo(() => {
    if (!semestersDetail.length) return null;
    return (
      semestersDetail.find((s) => s.semester === selectedSem) ||
      semestersDetail[semestersDetail.length - 1]
    );
  }, [semestersDetail, selectedSem]);

  const handlePrintStatement = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 space-y-4 animate-pulse">
        <div className="h-7 w-48 bg-slate-200 rounded-lg" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white rounded-xl border border-slate-200 p-4" />
          ))}
        </div>
        <div className="h-64 bg-white rounded-xl border border-slate-200" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3.5 space-y-3.5 text-slate-800">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Student marks
          </h1>
          <p className="text-xs text-slate-500">
            Published assessments and semester examination results
            {student.full_name ? ` · ${student.full_name}` : ''}
            {student.roll_number ? ` · ${student.roll_number}` : ''}
          </p>
        </div>
        <button
          onClick={handlePrintStatement}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#085447] bg-white border border-slate-200 rounded-lg hover:bg-teal-50/60 transition self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download statement
        </button>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Top Portal Cards / Tabs: Internal Marks & Results */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 print:hidden">
        <button
          type="button"
          onClick={() => setActiveTab('RESULTS')}
          className={`text-left rounded-xl border p-3.5 transition cursor-pointer flex items-center justify-between ${
            activeTab === 'RESULTS'
              ? 'bg-[#085447] text-white border-[#085447] shadow-xs'
              : 'bg-white text-slate-800 border-slate-200 hover:border-teal-300'
          }`}
        >
          <div>
            <p className={`text-[11px] font-bold ${activeTab === 'RESULTS' ? 'text-emerald-100' : 'text-slate-500'}`}>
              {isMbaPg
                ? 'PG MBA 4-Semester Scheme'
                : isMcaPg
                ? 'PG MCA Semester Grade Memorandum'
                : 'University & FYUGP Statement'}
            </p>
            <h2 className="text-sm font-black mt-0.5">Results</h2>
            <p className={`text-[11px] mt-0.5 ${activeTab === 'RESULTS' ? 'text-white/80' : 'text-slate-400'}`}>
              {isMbaPg
                ? 'S1 (700) · S2 (800+MOOC1) · S3 (Core+Elec+Intern+MOOC2) · S4 (Project/Viva)'
                : isMcaPg
                ? 'SGPA, Course Grades, S4 Dissertation & MCA-SE Pass Status'
                : 'All Semesters (Year-wise) · Subject-wise CCA & ESE marksheet'}
            </p>
          </div>
          <Award className={`w-6 h-6 shrink-0 ${activeTab === 'RESULTS' ? 'text-emerald-200' : 'text-[#085447]'}`} />
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('INTERNAL')}
          className={`text-left rounded-xl border p-3.5 transition cursor-pointer flex items-center justify-between ${
            activeTab === 'INTERNAL'
              ? 'bg-[#085447] text-white border-[#085447] shadow-xs'
              : 'bg-white text-slate-800 border-slate-200 hover:border-teal-300'
          }`}
        >
          <div>
            <p className={`text-[11px] font-bold ${activeTab === 'INTERNAL' ? 'text-emerald-100' : 'text-slate-500'}`}>
              Continuous Assessment Summary
            </p>
            <h2 className="text-sm font-black mt-0.5">Internal Marks</h2>
            <p className={`text-[11px] mt-0.5 ${activeTab === 'INTERNAL' ? 'text-white/80' : 'text-slate-400'}`}>
              Semester SGPA summary, credits earned &amp; continuous assessments
            </p>
          </div>
          <FileSpreadsheet className={`w-6 h-6 shrink-0 ${activeTab === 'INTERNAL' ? 'text-emerald-200' : 'text-[#085447]'}`} />
        </button>
      </div>

      {activeTab === 'RESULTS' ? (
        isMbaPg ? (
          <MbaMarksSheet
            initialSemester="ALL"
            title="PG MBA 4-Semester Marks Sheet"
          />
        ) : isMcaPg ? (
          <McaSemesterMemorandum initialSemester={selectedSem || 1} />
        ) : (
          <MarksResultSheet
            initialSemester="ALL"
            initialSubjectId="ALL"
            allowSubjectFilter={true}
            allowAllSemesters={true}
            title="Semester & Year-wise Results (CCA & ESE)"
          />
        )
      ) : (
        <>
          <InternalMarksDetailSheet
            initialSemester="ALL"
            initialSubjectId="ALL"
            allowAllSemesters={true}
            allowSubjectFilter={true}
            title="Semester & Subject-wise Internal Marks (Assignment + Model Exam)"
          />

          {/* Row 1: 4 Compact Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Cumulative CGPA</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {summary.cgpa !== null && summary.cgpa !== undefined
              ? Number(summary.cgpa).toFixed(2)
              : '—'}
          </p>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {summary.cgpa_subtitle || 'Completed semesters'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">
            {summary.last_completed_semester
              ? `Semester ${summary.last_completed_semester} SGPA`
              : 'Latest SGPA'}
          </p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {summary.latest_sgpa !== null && summary.latest_sgpa !== undefined
              ? Number(summary.latest_sgpa).toFixed(2)
              : '—'}
          </p>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {summary.latest_sgpa_subtitle || 'Awaiting published result'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Credits earned</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {summary.credits_earned ?? 0}{' '}
            <span className="text-base font-semibold text-slate-400">
              / {summary.total_credits_attempted ?? 0}
            </span>
          </p>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {summary.backlogs_count > 0
              ? `${summary.backlogs_count} backlog(s) pending`
              : summary.completed_courses_count
              ? `${summary.completed_courses_count} completed courses`
              : 'No completed courses yet'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Current internal marks</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {summary.current_internal_total ?? 0}{' '}
            <span className="text-base font-semibold text-slate-400">
              / {summary.current_internal_max ?? 0}
            </span>
          </p>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {summary.current_internal_subtitle ||
              (marksData?.current_semester
                ? `Semester ${marksData.current_semester} · Internal`
                : 'Internal assessment')}
          </p>
        </div>
      </div>

      {/* Row 2: Semester Performance Statement */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Semester performance statement</h2>
            <p className="text-[11px] text-slate-500">
              Ongoing semester results are excluded from cumulative CGPA until published.
            </p>
          </div>
          <span className="text-[10px] text-slate-400">
            ESE = End Semester Examination
          </span>
        </div>

        {semesterStatements.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
            No semester assessment records published yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3">Semester</th>
                  <th className="py-2 px-3">Internal</th>
                  <th className="py-2 px-3">ESE</th>
                  <th className="py-2 px-3">Total</th>
                  <th className="py-2 px-3">Result</th>
                  <th className="py-2 px-3">SGPA</th>
                  <th className="py-2 px-3">CGPA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {semesterStatements.map((row) => (
                  <tr key={row.semester} className="hover:bg-slate-50/70 transition">
                    <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                      Semester {row.semester}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {row.internal_scored ?? '—'} {row.internal_max ? `/ ${row.internal_max}` : ''}
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {row.is_published && row.ese_scored !== null
                        ? `${row.ese_scored} / ${row.ese_max}`
                        : 'Awaiting exam'}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                      {row.is_published && row.total_scored !== null
                        ? `${row.total_scored} / ${row.total_max}`
                        : 'Not final'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {row.is_published ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {row.result_label || 'Passed · Published'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          Ongoing
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {row.is_published && row.sgpa !== null
                        ? Number(row.sgpa).toFixed(2)
                        : 'Pending'}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {row.cgpa !== null && row.cgpa !== undefined
                        ? `${Number(row.cgpa).toFixed(2)}${!row.is_published ? '*' : ''}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Row 3: Semester Selector Pills + Course-Wise Marks Breakdown */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {activeSemDetail
                ? `Semester ${activeSemDetail.semester} · ${
                    activeSemDetail.is_current ? 'Internal assessment' : 'Published results'
                  }`
                : 'Course-wise assessment breakdown'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {activeSemDetail?.status_note ||
                (activeSemDetail?.is_current
                  ? 'Internal marks entered by assigned subject faculty'
                  : activeSemDetail
                  ? `${activeSemDetail.courses?.length || 0} courses · ${
                      activeSemDetail.credits_earned || 0
                    } credits earned`
                  : 'Select a semester to inspect course marks')}
            </p>
          </div>

          {semestersDetail.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {semestersDetail.map((semObj) => {
                const isSelected = activeSemDetail?.semester === semObj.semester;
                return (
                  <button
                    key={semObj.semester}
                    onClick={() => setSelectedSem(semObj.semester)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition border cursor-pointer ${
                      isSelected
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Semester {semObj.semester}
                    {semObj.is_current ? ' · Current' : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!activeSemDetail || !activeSemDetail.courses || activeSemDetail.courses.length === 0 ? (
          <div className="py-8 text-center bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
            <BookOpen className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
            <p className="text-xs font-semibold text-slate-600">
              No marks entered yet{activeSemDetail ? ` for Semester ${activeSemDetail.semester}` : ''}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Course marks will appear automatically once faculty enters assessments.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3">Code</th>
                  <th className="py-2 px-3">Course</th>
                  <th className="py-2 px-3">Credits</th>
                  <th className="py-2 px-3">Internal / {activeSemDetail.internal_max_per_course || 25}</th>
                  <th className="py-2 px-3">ESE / {activeSemDetail.ese_max_per_course || 75}</th>
                  <th className="py-2 px-3">Total</th>
                  <th className="py-2 px-3">Grade / GP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeSemDetail.courses.map((course) => {
                  const courseCode = course.course_code ?? course.code ?? '';
                  const courseName = course.course_name ?? course.name ?? '';
                  const internalVal = course.internal_marks ?? course.internal_scored;
                  const eseVal = course.ese_marks ?? course.ese_scored;
                  const totalVal = course.total_marks ?? course.total_scored;
                  return (
                  <tr key={courseCode || courseName} className="hover:bg-slate-50/70 transition">
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {courseCode}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-700">{courseName}</td>
                    <td className="py-2 px-3 text-slate-600">{course.credits}</td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800">
                      {internalVal !== null && internalVal !== undefined
                        ? internalVal
                        : 'Pending'}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {eseVal !== null && eseVal !== undefined
                        ? eseVal
                        : 'Awaiting exam'}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800">
                      {totalVal !== null && totalVal !== undefined
                        ? totalVal
                        : '—'}
                    </td>
                    <td className="py-2 px-3 font-semibold text-[#085447] whitespace-nowrap">
                      {course.grade
                        ? `${course.grade}${course.grade_point ? ` / ${course.grade_point}` : ''}`
                        : '—'}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeSemDetail?.is_current && (
          <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-lg bg-teal-50/70 border border-teal-200/80 text-[11px] text-teal-900">
            <Info className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <span>
              <strong>Current semester ongoing:</strong> Final internal totals, grades, and SGPA will update once semester results are published.
            </span>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};

export default StudentMarks;