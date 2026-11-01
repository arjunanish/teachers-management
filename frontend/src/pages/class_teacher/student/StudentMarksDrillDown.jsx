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
  User
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function StudentMarksDrillDown({ onBack }) {
  const [students, setStudents] = useState([]);
  const [className, setClassName] = useState('');
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Drill-down State for Selected Student
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [detailData, setDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Load Class Performance Roster
  const loadClassPerformance = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/grading/marks/class-performance/');
      setStudents(res.data?.students || []);
      setClassName(res.data?.class_name || 'BCA Semester 3');
    } catch (err) {
      console.error('Failed to load marks:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClassPerformance();
  }, []);

  // Load Detailed Marksheet for a Student
  const handleSelectStudent = async (student) => {
    try {
      setSelectedStudent(student);
      setDetailLoading(true);
      const res = await apiClient.get('/grading/marks/student-sheet/', {
        params: { enrollment_id: student.enrollment_id }
      });
      setDetailData(res.data);
    } catch (err) {
      console.error('Failed to load student sheet:', err);
    } finally {
      setDetailLoading(false);
    }
  };

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        String(s.roll_number).toLowerCase().includes(q) ||
        String(s.admission_number).toLowerCase().includes(q)
      );
    });
  }, [students, searchQuery]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3 font-sans">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading student marks and performance...</span>
      </div>
    );
  }

  // ==============================================================
  // VIEW 2: INDIVIDUAL STUDENT DETAILED MARKSHEET
  // ==============================================================
  if (selectedStudent) {
    const studentInfo = detailData?.student || selectedStudent;
    const marksList = detailData?.marks || [];

    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
          <div>
            <button
              onClick={() => setSelectedStudent(null)}
              className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Students List</span>
            </button>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              {studentInfo.name}'s Academic Marksheet
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Roll No: {studentInfo.roll_number} · Admission: {studentInfo.admission_number} · {studentInfo.class_name}
            </p>
          </div>

          <button
            onClick={() => window.print()}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-2 self-start sm:self-auto cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Print Marksheet</span>
          </button>
        </div>

        {/* Student Overall Score Banner */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Overall Percentage</span>
            <span className="text-2xl font-black text-[#085447]">{selectedStudent.overall_percentage}%</span>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Performance Standing</span>
            <span className="text-sm font-bold text-slate-800 mt-1 inline-block px-3 py-0.5 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200">
              {selectedStudent.performance_tier}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Assessments Recorded</span>
            <span className="text-2xl font-black text-slate-900">{marksList.length} Exams</span>
          </div>
        </div>

        {/* Detailed Marksheet Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Assessment Title</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Faculty</th>
                  <th className="py-3 px-4 text-center">Max Marks</th>
                  <th className="py-3 px-4 text-center">Marks Obtained</th>
                  <th className="py-3 px-4 text-center">Percentage</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detailLoading ? (
                  <tr>
                    <td colSpan="8" className="py-12 text-center text-slate-400">
                      <Loader2 className="w-6 h-6 text-[#085447] animate-spin mx-auto mb-2" />
                      Loading student assessments...
                    </td>
                  </tr>
                ) : marksList.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="py-12 text-center text-slate-400 font-medium">
                      No examination marks recorded for this student yet.
                    </td>
                  </tr>
                ) : (
                  marksList.map((m) => (
                    <tr key={m.mark_id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{m.subject_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{m.subject_code}</div>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">{m.assessment_title}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                          {m.assessment_type}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{m.faculty_name}</td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-500">{m.max_marks}</td>
                      <td className="py-3 px-4 text-center font-mono font-black text-slate-900 text-sm">
                        {m.marks_obtained !== null ? m.marks_obtained : '-'}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-emerald-800">
                        {m.percentage !== null ? `${m.percentage}%` : '-'}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          {m.status}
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
    );
  }

  // ==============================================================
  // VIEW 1: STUDENTS LIST WITH PERFORMANCE SUMMARY
  // ==============================================================
  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Students Hub</span>
          </button>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Class Marks & Performance</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {className} · Select any student to drill down into their complete subject-wise marksheet.
          </p>
        </div>
      </div>

      {/* Search Input */}
      <div className="relative max-w-md">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search student name or roll number..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs"
        />
      </div>

      {/* Students Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Roll No</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">Admission No</th>
                <th className="py-3 px-4 text-center">Assessments</th>
                <th className="py-3 px-4 text-center">Overall %</th>
                <th className="py-3 px-4 text-center">Standing</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan="7" className="py-12 text-center text-slate-400 font-medium">
                    No students found matching your search.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((s) => (
                  <tr key={s.enrollment_id} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-4 font-mono font-bold text-slate-700">{s.roll_number}</td>
                    <td className="py-3 px-4 font-bold text-slate-900">{s.name}</td>
                    <td className="py-3 px-4 font-mono text-slate-500">{s.admission_number}</td>
                    <td className="py-3 px-4 text-center font-bold text-slate-600">{s.assessments_count} Exams</td>
                    <td className="py-3 px-4 text-center font-mono font-black text-[#085447] text-sm">
                      {s.overall_percentage}%
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {s.performance_tier}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        onClick={() => handleSelectStudent(s)}
                        className="px-3 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                      >
                        View Marksheet &rarr;
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}