import React, { useState, useEffect, useMemo } from 'react';
import StudentDirectory from './StudentDirectory';
import StudentProfileDetail from './StudentProfileDetail';
import CourseRegistration from './CourseRegistration';
import TeacherMarks from './TeacherMarks';
import TeacherInternalMarks from './TeacherInternalMarks';
import TeacherResults from './TeacherResults';
import TeacherDisciplinary from './TeacherDisciplinary'; // 🔥 ഇവിടെ ഇംപോർട്ട് ചെയ്തു
import TeacherNotes from './TeacherNotes';
import TeacherFine from '../TeacherFine';
import {
  Users,
  Search,
  BookOpen,
  Award,
  FileCheck,
  ShieldAlert,
  Receipt,
  Download,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ArrowLeft
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';

export default function TeacherStudents() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modular Navigation Modes:
  // 'hub' | 'directory' | 'profile' | 'course-registration' | 'marks' | 'internals' | 'results' | 'disciplinary' | 'notes' | 'fine'
  const [viewMode, setViewMode] = useState('hub');
  const [previousView, setPreviousView] = useState('hub');
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchRoster = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await teacherService.getClassRoster();
      setData(res);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load class roster from server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoster();
  }, []);

  const metrics = useMemo(() => {
    if (!data?.students || data.students.length === 0) {
      return { total: 0, avgAttendance: 0, shortageCount: 0, goodStandingCount: 0 };
    }
    const total = data.students.length;
    const sumAtt = data.students.reduce((acc, s) => acc + (s.attendance_percentage || 0), 0);
    const avgAtt = (sumAtt / total).toFixed(1);
    const shortageCount = data.students.filter((s) => s.has_shortage).length;
    return { total, avgAttendance: avgAtt, shortageCount, goodStandingCount: total - shortageCount };
  }, [data]);

  const handleOpenProfile = (studentId, fromView = 'directory') => {
    setSelectedStudentId(studentId);
    setPreviousView(fromView);
    setViewMode('profile');
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] space-y-3 font-sans">
        <RefreshCw className="w-8 h-8 text-[#085447] animate-spin" />
        <p className="text-sm font-semibold text-slate-600">Loading students module...</p>
      </div>
    );
  }

  if (error || !data?.is_class_teacher) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-6 bg-white rounded-2xl border border-slate-200 shadow-sm text-center font-sans">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-800">{error || 'No Active Class Teacher Assignment'}</h3>
        <p className="text-xs text-slate-500 mt-1">
          {data?.message || 'You are not assigned as a Class Teacher for any active cohort in this academic year.'}
        </p>
        <button
          onClick={fetchRoster}
          className="mt-4 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-semibold cursor-pointer"
        >
          Retry Connection
        </button>
      </div>
    );
  }

  // ==============================================================
  // MODULAR SUB-VIEW RENDERING
  // ==============================================================
  if (viewMode === 'profile' && selectedStudentId) {
    return (
      <StudentProfileDetail
        studentId={selectedStudentId}
        onBack={() => setViewMode(previousView || 'directory')}
      />
    );
  }

  if (viewMode === 'course-registration') {
    return (
      <CourseRegistration
        classId={data?.class_id || data?.id}
        initialSemester={data?.year_number ? String(data.year_number * 2 - 1) : undefined}
        cohortName={data?.class_name}
        onBack={() => setViewMode('hub')}
        onSelectStudentProfile={(id) => handleOpenProfile(id, 'course-registration')}
      />
    );
  }

  if (viewMode === 'marks') {
    return (
      <TeacherMarks 
        classId={data?.class_id || data?.id}
        cohortName={data?.class_name || 'BCA S5 3rd Year (2024-2027)'}
        initialStudents={data?.students || []}
        initialSemester={data?.year_number ? String(data.year_number * 2 - 1) : '5'}
        onBack={() => setViewMode('hub')} 
      />
    );
  }

  if (viewMode === 'internals') {
    return (
      <TeacherInternalMarks 
        classId={data?.class_id || data?.id}
        initialStudents={data?.students || []}
        initialSemester={data?.year_number ? String(data.year_number * 2 - 1) : '5'}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'results') {
    return (
      <TeacherResults 
        classId={data?.class_id || data?.id}
        initialStudents={data?.students || []}
        initialSemester={data?.year_number ? String(data.year_number * 2 - 1) : '5'}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  // 🔥 ഡിസിപ്ലിനറി പുതിയ മൊഡ്യൂളിലേക്ക് മാറ്റി
  if (viewMode === 'disciplinary') {
    return (
      <TeacherDisciplinary
        classId={data?.class_id || data?.id}
        initialSemester={data?.year_number ? String(data.year_number * 2 - 1) : '5'}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'directory') {
    return (
      <StudentDirectory
        onBack={() => setViewMode('hub')}
        onSelectStudent={(id) => handleOpenProfile(id, 'directory')}
        onOpenProfile={(id) => handleOpenProfile(id, 'directory')}
      />
    );
  }

  if (viewMode === 'fine') {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setViewMode('hub')}
          className="px-3.5 py-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Students Hub</span>
        </button>
        <TeacherFine />
      </div>
    );
  }

  if (viewMode === 'notes') {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setViewMode('hub')}
          className="px-3.5 py-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Students Hub</span>
        </button>
        <TeacherNotes />
      </div>
    );
  }

  // ==============================================================
  // LEVEL 1: STUDENTS HUB (EXACT 8 CARDS)
  // ==============================================================
  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 pb-12 font-sans animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
            <span>Class teacher</span>
            <span>&gt;</span>
            <span className="text-slate-700 font-semibold">Dashboard</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">Students</h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Your assigned class register · {data.class_name} · {metrics.total} enrolled students
          </p>
        </div>
      </div>

      {/* Cohort Info */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[260px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search student name or ID"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium shadow-xs"
          />
        </div>
        <div className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-xs">
          Year {data.year_number || 3} (Semester {data.year_number ? data.year_number * 2 - 1 : 5})
        </div>
        <div className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-xs">
          {data.course_name}
        </div>
      </div>

      {/* THE 8 HUB CARDS GRID */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {/* Card 1: Student Profile */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md">{metrics.total}</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Student Profile</h3>
            <p className="text-xs text-slate-500 mt-1">Personal and academic details.</p>
          </div>
          <button
            onClick={() => setViewMode('directory')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 2: Course Registration */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <BookOpen className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">Audit</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Course Registration</h3>
            <p className="text-xs text-slate-500 mt-1">Student course enrollment status and basket audit.</p>
          </div>
          <button
            onClick={() => setViewMode('course-registration')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-indigo-50 hover:text-indigo-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 3: Marks */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                <Award className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-md">85.4%</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Marks</h3>
            <p className="text-xs text-slate-500 mt-1">Examination scores, breakdown and academic records.</p>
          </div>
          <button
            onClick={() => setViewMode('marks')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-purple-50 hover:text-purple-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 4: Internal Marks */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
                <FileCheck className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md">Continuous</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Internal Marks</h3>
            <p className="text-xs text-slate-500 mt-1">Continuous assessment records and split-up.</p>
          </div>
          <button
            onClick={() => setViewMode('internals')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-teal-50 hover:text-teal-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 5: Results */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">Published</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Results</h3>
            <p className="text-xs text-slate-500 mt-1">Semester-wise result declarations and SGPA scores.</p>
          </div>
          <button
            onClick={() => setViewMode('results')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 6: Disciplinary Records */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-md">Active Cases</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Disciplinary Records</h3>
            <p className="text-xs text-slate-500 mt-1">Incident logs, violation reports, and teacher action memos.</p>
          </div>
          <button
            onClick={() => setViewMode('disciplinary')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-rose-50 hover:text-rose-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 7: Notes */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <BookOpen className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">Subject Hub</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Notes</h3>
            <p className="text-xs text-slate-500 mt-1">Subject cards and learning materials.</p>
          </div>
          <button
            onClick={() => setViewMode('notes')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-amber-50 hover:text-amber-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>

        {/* Card 8: Fine */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#085447] flex items-center justify-center">
                <Receipt className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-[#085447] bg-emerald-50 px-2 py-0.5 rounded-md">Register</span>
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-4">Fine</h3>
            <p className="text-xs text-slate-500 mt-1">Class fine register · Issue fines, track dues, view receipts.</p>
          </div>
          <button
            onClick={() => setViewMode('fine')}
            className="mt-5 w-fit px-3.5 py-1.5 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            View Details
          </button>
        </div>
      </div>
    </div>
  );
}