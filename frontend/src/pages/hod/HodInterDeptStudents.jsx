import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Search, 
  RotateCcw, 
  Download, 
  X, 
  Loader2, 
  Building2, 
  Users, 
  AlertCircle, 
  Mail, 
  Phone,
  ChevronDown,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  BookOpen
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';
import { useHodStream } from '../../context/HodStreamContext';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import MbaTrackMinorRoster from '../pg/mba/hod/MbaTrackMinorRoster';

export default function HodInterDeptStudents() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const { isEnglishDept, activeCourse, activeStream } = hodStream || {};

  const isMbaPg = useMemo(
    () => isMbaPgContext({ user, stream: hodStream }),
    [user, hodStream]
  );

  // Core Data States from Live API
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [deptInfo, setDeptInfo] = useState(null);

  // Dynamic Filter Options returned strictly from backend
  const [filterOptions, setFilterOptions] = useState({
    batches: [],
    semesters: [],
    course_types: [],
    home_departments: []
  });

  const [courseSummaries, setCourseSummaries] = useState([]);
  const [students, setStudents] = useState([]);

  // Selected Filters
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedCourseType, setSelectedCourseType] = useState('ALL');
  const [selectedHomeDept, setSelectedHomeDept] = useState('ALL');
  const [selectedSubjectId, setSelectedSubjectId] = useState(null);
  const [selectedBasketItemId, setSelectedBasketItemId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Table Sorting State
  const [sortField, setSortField] = useState('student_name');
  const [sortDirection, setSortDirection] = useState('asc'); // 'asc' | 'desc'

  // Student Detail Modal (Read-Only)
  const [selectedStudentDetail, setSelectedStudentDetail] = useState(null);

  // 1. Fetch Inter-Departmental Data from Live API
  const fetchData = useCallback(async (isBackground = false) => {
    if (isMbaPg) {
      setLoading(false);
      return;
    }
    try {
      if (isBackground) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const params = {};
      if (selectedBatch && selectedBatch !== 'ALL') params.batch = selectedBatch;
      if (selectedSemester && selectedSemester !== 'ALL') params.semester = selectedSemester;
      if (selectedCourseType && selectedCourseType !== 'ALL') params.course_type = selectedCourseType;
      if (selectedHomeDept && selectedHomeDept !== 'ALL') params.home_dept = selectedHomeDept;
      if (selectedBasketItemId) params.basket_item_id = selectedBasketItemId;
      else if (selectedSubjectId) params.subject_id = selectedSubjectId;
      if (isEnglishDept && activeCourse?.id) params.course_id = activeCourse.id;
      if (isEnglishDept && activeStream) params.stream = activeStream;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const data = await hodService.getInterDepartmentalStudents(params);

      if (data) {
        setDeptInfo(data.department || null);
        
        // Dynamic Filter Options
        if (data.filter_options) {
          const bList = data.filter_options.batches || [];
          const sList = data.filter_options.semesters || [];
          const ctList = data.filter_options.course_types || [];
          const hdList = data.filter_options.home_departments || [];

          setFilterOptions({
            batches: bList,
            semesters: sList,
            course_types: ctList,
            home_departments: hdList
          });

          // Initialize batch and semester if not selected yet
          if (!selectedBatch && data.selected_batch) {
            setSelectedBatch(data.selected_batch);
          } else if (!selectedBatch && bList.length > 0) {
            setSelectedBatch(bList[0]);
          }

          if (!selectedSemester && data.selected_semester) {
            setSelectedSemester(String(data.selected_semester));
          } else if (!selectedSemester && sList.length > 0) {
            setSelectedSemester(String(sList[0]));
          }
        }

        setCourseSummaries(data.course_summaries || []);
        setStudents(data.students || []);
      }
    } catch (err) {
      console.error('Failed to load inter-departmental students:', err);
      setError(err.response?.data?.detail || 'Failed to load inter-departmental students.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedBatch, selectedSemester, selectedCourseType, selectedHomeDept, selectedBasketItemId, selectedSubjectId, searchQuery, isEnglishDept, activeCourse?.id, activeStream]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Handle stream pill click
  const handleSelectStream = (streamId) => {
    setSelectedCourseType(streamId);
    setSelectedSubjectId(null);
    setSelectedBasketItemId(null);
  };

  // Toggle selection on an offered course card
  const handleToggleCourseCard = (card) => {
    if (selectedBasketItemId === card.basket_item_id || selectedSubjectId === card.subject_id) {
      setSelectedBasketItemId(null);
      setSelectedSubjectId(null);
    } else {
      setSelectedBasketItemId(card.basket_item_id);
      setSelectedSubjectId(card.subject_id);
    }
  };

  // Handle column header sort toggle
  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  // Client-side sorted student list
  const sortedStudents = useMemo(() => {
    if (!students || students.length === 0) return [];
    const list = [...students];

    list.sort((a, b) => {
      let aVal = a[sortField];
      let bVal = b[sortField];

      if (sortField === 'student_name') {
        aVal = (a.student_name || '').toLowerCase();
        bVal = (b.student_name || '').toLowerCase();
      } else if (sortField === 'register_number') {
        aVal = (a.register_number || a.admission_number || '').toLowerCase();
        bVal = (b.register_number || b.admission_number || '').toLowerCase();
      } else if (sortField === 'home_department') {
        aVal = (a.home_dept_code || a.home_department?.name || '').toLowerCase();
        bVal = (b.home_dept_code || b.home_department?.name || '').toLowerCase();
      } else if (sortField === 'batch_sem') {
        aVal = (a.batch_sem_display || '').toLowerCase();
        bVal = (b.batch_sem_display || '').toLowerCase();
      } else if (sortField === 'course_stream') {
        aVal = (a.stream_course_display || '').toLowerCase();
        bVal = (b.stream_course_display || '').toLowerCase();
      } else if (sortField === 'attendance') {
        aVal = a.attendance_percentage !== null && a.attendance_percentage !== undefined ? a.attendance_percentage : -1;
        bVal = b.attendance_percentage !== null && b.attendance_percentage !== undefined ? b.attendance_percentage : -1;
      } else if (sortField === 'internal_marks') {
        aVal = a.internal_marks?.percentage !== undefined && a.internal_marks?.percentage !== null ? a.internal_marks.percentage : -1;
        bVal = b.internal_marks?.percentage !== undefined && b.internal_marks?.percentage !== null ? b.internal_marks.percentage : -1;
      }

      if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });

    return list;
  }, [students, sortField, sortDirection]);

  // Export CSV of currently displayed students
  const handleExportCSV = () => {
    if (students.length === 0) return;
    const headers = [
      'Student Name',
      'Admission No',
      'Register No',
      'Roll No',
      'Home Department',
      'Batch & Semester',
      'Course Code',
      'Course Name',
      'Stream',
      'Faculty Instructor',
      'Attendance %',
      'Attendance Details',
      'Internal Marks',
      'Status'
    ];

    const rows = sortedStudents.map((s) => [
      `"${s.student_name}"`,
      `"${s.admission_number}"`,
      `"${s.register_number}"`,
      `"${s.roll_number}"`,
      `"${s.home_dept_code || s.home_department?.code || s.home_department?.name || ''}"`,
      `"${s.batch_sem_display || (s.admission_batch + ' S' + s.semester)}"`,
      `"${s.course_code}"`,
      `"${s.course_name}"`,
      `"${s.stream || s.paper_type}"`,
      `"${s.faculty_name}"`,
      `"${s.attendance_percentage !== null ? s.attendance_percentage + '%' : 'Not recorded yet'}"`,
      `"${s.attendance_display}"`,
      `"${s.marks_display}"`,
      `"${s.status}"`
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `inter_dept_students_${deptInfo?.code || 'dept'}_sem${selectedSemester}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Generate deterministic avatar color from name
  const getAvatarBg = (name) => {
    const colors = [
      'bg-emerald-100 text-[#0F4C3A]',
      'bg-teal-100 text-teal-800',
      'bg-sky-100 text-sky-800',
      'bg-indigo-100 text-indigo-800',
      'bg-purple-100 text-purple-800',
      'bg-amber-100 text-amber-800',
      'bg-rose-100 text-rose-800'
    ];
    let hash = 0;
    for (let i = 0; i < (name || '').length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  };

  // Render sort direction icon
  const renderSortIcon = (field) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 ml-1 inline-block" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#0F4C3A] ml-1 inline-block" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#0F4C3A] ml-1 inline-block" />
    );
  };

  if (isMbaPg) {
    return <MbaTrackMinorRoster />;
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col justify-start gap-6 pb-20 font-sans">
      
      {/* 1. Header Banner: Breadcrumbs + Title + View-Only Action Buttons (Refresh & Export) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <span>Home</span>
            <span>/</span>
            <span className="text-[#0F4C3A] font-semibold">Inter-Departmental Students</span>
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight leading-tight">
            Inter-Departmental Students
          </h1>
          <p className="text-xs text-slate-500 font-normal">
            {deptInfo?.name || deptInfo?.code || user?.department_code || 'Department'} department — Outside students enrolled in Minor 1, Minor 2, and MDC courses
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-center">
          <button
            onClick={() => fetchData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition shadow-2xs disabled:opacity-60"
            title="Refresh current data from live database"
          >
            <RotateCcw className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleExportCSV}
            disabled={students.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F4C3A] bg-[#0F4C3A]/10 border border-[#0F4C3A]/20 rounded-xl hover:bg-[#0F4C3A]/20 transition shadow-2xs disabled:opacity-50"
            title="Export filtered roster to CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 2. Error Banner */}
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => fetchData()} className="font-bold underline ml-3">Retry</button>
        </div>
      )}

      {/* 3. Single Clean Filter Bar (No Bulk Enter Marks — HOD is View-Only) */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex flex-wrap items-end gap-3.5">
        
        {/* Admission Batch / Year Dropdown */}
        <div className="flex flex-col gap-1 min-w-[130px]">
          <label className="text-[11px] font-semibold text-slate-500">
            Admission Batch / Year
          </label>
          <div className="relative">
            <select
              value={selectedBatch}
              onChange={(e) => {
                setSelectedBatch(e.target.value);
                setSelectedSubjectId(null);
                setSelectedBasketItemId(null);
              }}
              className="w-full appearance-none bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 pr-8 focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]"
            >
              <option value="ALL">All Batches</option>
              {filterOptions.batches.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Semester Dropdown (Dynamically driven by Admin-enabled semesters) */}
        <div className="flex flex-col gap-1 min-w-[120px]">
          <label className="text-[11px] font-semibold text-slate-500">
            Semester
          </label>
          <div className="relative">
            <select
              value={selectedSemester}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                setSelectedSubjectId(null);
                setSelectedBasketItemId(null);
              }}
              className="w-full appearance-none bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 pr-8 focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]"
            >
              <option value="ALL">All Active Semesters</option>
              {filterOptions.semesters.map((s) => (
                <option key={s} value={s}>Semester {s}</option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Course stream Pills (Dynamically only streams offered for this batch & sem) */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500">
            Course stream
          </label>
          <div className="flex items-center gap-1.5 py-0.5">
            {filterOptions.course_types.map((ct) => {
              const isActive = selectedCourseType === ct.id;
              return (
                <button
                  key={ct.id}
                  onClick={() => handleSelectStream(ct.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition shrink-0 ${
                    isActive
                      ? 'bg-[#0F4C3A] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium'
                  }`}
                >
                  {ct.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Feeder Department Dropdown (Derived strictly from registered outside students) */}
        <div className="flex flex-col gap-1 min-w-[150px]">
          <label className="text-[11px] font-semibold text-slate-500">
            Feeder Department
          </label>
          <div className="relative">
            <select
              value={selectedHomeDept}
              onChange={(e) => setSelectedHomeDept(e.target.value)}
              disabled={filterOptions.home_departments.length === 0}
              className={`w-full appearance-none bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 pr-8 focus:outline-none focus:ring-2 focus:ring-[#0F4C3A] ${
                filterOptions.home_departments.length === 0 ? 'opacity-60 cursor-not-allowed' : ''
              }`}
            >
              <option value="ALL">
                {filterOptions.home_departments.length > 0 
                  ? `All Feeder Depts (${filterOptions.home_departments.length})` 
                  : 'No Feeder Depts Yet'}
              </option>
              {filterOptions.home_departments.map((d) => (
                <option key={d.id} value={d.code || d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Search Student Input */}
        <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
          <label className="text-[11px] font-semibold text-transparent select-none">
            Search
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student name, register no, admission no..."
              className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F4C3A]"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

      </div>

      {/* 4. Section Course: Clean White Cards Row from HOD's Department Basket */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-800 tracking-tight">
            Course
          </h2>

          {(selectedBasketItemId || selectedSubjectId) && (
            <button
              onClick={() => {
                setSelectedBasketItemId(null);
                setSelectedSubjectId(null);
              }}
              className="text-xs font-bold text-[#0F4C3A] hover:underline"
            >
              Clear course card selection
            </button>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-28 bg-slate-100 rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : courseSummaries.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 border border-slate-200/80 text-center text-slate-400 text-xs">
            No Minor or MDC courses configured in your Department Basket for this batch & semester.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {courseSummaries.map((course) => {
              const isSelected = selectedBasketItemId === course.basket_item_id || selectedSubjectId === course.subject_id;

              return (
                <div
                  key={course.basket_item_id || course.subject_id}
                  onClick={() => handleToggleCourseCard(course)}
                  className={`bg-white rounded-2xl p-4 border transition-all cursor-pointer flex flex-col justify-between shadow-2xs hover:shadow-xs min-h-[110px] ${
                    isSelected
                      ? 'border-[#0F4C3A] ring-2 ring-[#0F4C3A]/20 bg-emerald-50/15'
                      : 'border-slate-200/80 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm leading-snug line-clamp-1" title={course.course_name}>
                      {course.stream}: {course.course_name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 font-normal line-clamp-1" title={course.home_departments_display}>
                      {course.home_departments_display}
                    </p>
                  </div>

                  <div className="mt-4">
                    <p className="text-sm font-bold text-slate-900">
                      {course.enrolled_outside_students_count} Students
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 5. Section Students: Clean Table with Column Sorting & Click-to-Detail */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-800 tracking-tight">
            Students
          </h2>

          <span className="text-xs text-slate-400 font-medium">
            Showing {sortedStudents.length} {sortedStudents.length === 1 ? 'student' : 'students'} (Click any row to inspect marks & attendance)
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          {loading ? (
            <div className="p-12 text-center flex flex-col items-center justify-center gap-3">
              <Loader2 className="w-7 h-7 text-[#0F4C3A] animate-spin" />
              <p className="text-xs text-slate-500 font-semibold">Loading student roster...</p>
            </div>
          ) : sortedStudents.length === 0 ? (
            <div className="p-14 text-center flex flex-col items-center justify-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-800">No Inter-Departmental Students Found</h3>
              <p className="text-xs text-slate-500 max-w-md">
                No outside students registered for this batch, semester, or course stream.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/75 text-slate-600 font-semibold text-xs border-b border-slate-200/70 select-none">
                  <tr>
                    <th 
                      onClick={() => handleSort('student_name')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Student Name</span>
                      {renderSortIcon('student_name')}
                    </th>
                    <th 
                      onClick={() => handleSort('register_number')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Register No</span>
                      {renderSortIcon('register_number')}
                    </th>
                    <th 
                      onClick={() => handleSort('home_department')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Home Dept</span>
                      {renderSortIcon('home_department')}
                    </th>
                    <th 
                      onClick={() => handleSort('batch_sem')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Batch & Sem</span>
                      {renderSortIcon('batch_sem')}
                    </th>
                    <th 
                      onClick={() => handleSort('course_stream')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Course / Stream</span>
                      {renderSortIcon('course_stream')}
                    </th>
                    <th 
                      onClick={() => handleSort('attendance')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Attendance</span>
                      {renderSortIcon('attendance')}
                    </th>
                    <th 
                      onClick={() => handleSort('internal_marks')} 
                      className="py-3.5 px-4 cursor-pointer hover:bg-slate-100/60 transition"
                    >
                      <span>Internal Marks</span>
                      {renderSortIcon('internal_marks')}
                    </th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {sortedStudents.map((student) => {
                    const attPct = student.attendance_percentage;
                    const avatarStyle = getAvatarBg(student.student_name);

                    return (
                      <tr 
                        key={student.registration_id} 
                        onClick={() => setSelectedStudentDetail(student)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                        title="Click to view detailed attendance and internal marks"
                      >
                        
                        {/* Student Name: Avatar + Full Name + ID */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className={`w-9 h-9 rounded-full font-bold text-xs flex items-center justify-center shrink-0 ${avatarStyle}`}>
                              {student.student_name.slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <p className="font-semibold text-slate-900 text-xs leading-tight">
                                {student.student_name}
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                                ID: {student.admission_number || student.register_number}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Register No */}
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {student.register_number || student.admission_number || '—'}
                        </td>

                        {/* Home Dept */}
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                            {student.home_dept_code || student.home_department?.code || student.home_department?.name || '—'}
                          </span>
                        </td>

                        {/* Batch & Sem: e.g. 2025-28 S3 */}
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {student.batch_sem_display || `${student.admission_batch} S${student.semester}`}
                        </td>

                        {/* Course / Stream: e.g. Minor 1: Web Tech */}
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {student.stream_course_display || `${student.stream}: ${student.course_name}`}
                        </td>

                        {/* Attendance: Colored Pill Badge */}
                        <td className="py-3 px-4">
                          {attPct !== null && attPct !== undefined ? (
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                attPct >= 75.0
                                  ? 'bg-[#E8F8F0] text-[#0F4C3A]'
                                  : attPct >= 65.0
                                  ? 'bg-[#FFF4E5] text-[#B76E00]'
                                  : 'bg-[#FDE8E8] text-[#9B1C1C]'
                              }`}
                            >
                              {attPct}%
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs font-medium">Not recorded</span>
                          )}
                        </td>

                        {/* Internal Marks (entered by faculty) */}
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {student.internal_marks && student.internal_marks.obtained !== null ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-[#0F4C3A] border border-emerald-200">
                              {student.marks_display}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs font-medium">Not entered yet</span>
                          )}
                        </td>

                        {/* Actions: View Details Pill Button */}
                        <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setSelectedStudentDetail(student)}
                            className="px-3.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-full hover:bg-slate-50 transition shadow-2xs whitespace-nowrap"
                          >
                            View Details
                          </button>
                        </td>

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 6. Read-Only Student Attendance & Internal Marks Detail Modal */}
      {selectedStudentDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-100 p-6 space-y-5 animate-scaleUp">
            
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className={`w-12 h-12 rounded-2xl font-black text-base flex items-center justify-center shadow-xs ${getAvatarBg(selectedStudentDetail.student_name)}`}>
                  {selectedStudentDetail.student_name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 leading-tight">
                    {selectedStudentDetail.student_name}
                  </h3>
                  <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                    <span className="font-mono font-bold text-slate-700">{selectedStudentDetail.admission_number || selectedStudentDetail.register_number}</span>
                    <span>·</span>
                    <span>{selectedStudentDetail.gender || 'Student'}</span>
                    <span>·</span>
                    <span className="text-[#0F4C3A] font-bold">
                      {selectedStudentDetail.home_dept_name || selectedStudentDetail.home_department?.name || selectedStudentDetail.home_dept_code}
                    </span>
                  </p>
                </div>
              </div>

              <button
                onClick={() => setSelectedStudentDetail(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition"
                title="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Academic & Government Identifiers */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100">
                <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider block">Register Number</span>
                <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block">
                  {selectedStudentDetail.register_number || '—'}
                </span>
              </div>

              <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100">
                <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider block">APAAR / ABC ID</span>
                <span className="font-mono font-bold text-[#0F4C3A] text-sm mt-0.5 block">
                  {selectedStudentDetail.apaar_id || 'Not Assigned'}
                </span>
              </div>
            </div>

            {/* Home Department & Cohort Information */}
            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Home Department & Academic Batch
              </h4>
              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Home Department:</span>
                  <span className="font-bold text-slate-800">
                    {selectedStudentDetail.home_dept_name || selectedStudentDetail.home_department?.name} ({selectedStudentDetail.home_dept_code || selectedStudentDetail.home_department?.code})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Admission Batch:</span>
                  <span className="font-semibold text-slate-800">{selectedStudentDetail.admission_batch || 'Batch'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Home Class Roster:</span>
                  <span className="font-semibold text-slate-800">{selectedStudentDetail.class_name || 'Class Roster'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Roll Number:</span>
                  <span className="font-mono font-bold text-slate-800">{selectedStudentDetail.roll_number || '—'}</span>
                </div>
              </div>
            </div>

            {/* Registered Minor / MDC Course Card */}
            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Offered Minor / MDC Subject
              </h4>
              <div className="bg-emerald-50/40 rounded-2xl p-4 border border-emerald-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-slate-900 text-sm">{selectedStudentDetail.course_code}</span>
                    <p className="font-bold text-slate-800 text-xs">{selectedStudentDetail.course_name}</p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#0F4C3A] text-white">
                    {selectedStudentDetail.stream || selectedStudentDetail.paper_type}
                  </span>
                </div>

                <div className="pt-2 border-t border-emerald-100/60 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-500 block">Semester:</span>
                    <span className="font-bold text-slate-800">Semester {selectedStudentDetail.semester}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Credits:</span>
                    <span className="font-bold text-slate-800">{selectedStudentDetail.credits} Credits</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">Teaching Faculty Instructor:</span>
                    <span className="font-bold text-slate-800">{selectedStudentDetail.faculty_name}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Attendance Detail Section */}
            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Subject Attendance Record
              </h4>
              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-2">
                {selectedStudentDetail.attendance_percentage !== null ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 font-medium">Attendance Percentage:</span>
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        selectedStudentDetail.attendance_percentage >= 75.0
                          ? 'bg-[#E8F8F0] text-[#0F4C3A]'
                          : selectedStudentDetail.attendance_percentage >= 65.0
                          ? 'bg-[#FFF4E5] text-[#B76E00]'
                          : 'bg-[#FDE8E8] text-[#9B1C1C]'
                      }`}>
                        {selectedStudentDetail.attendance_percentage}%
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Conducted Sessions:</span>
                      <span className="font-semibold text-slate-800">
                        {selectedStudentDetail.attended_sessions} of {selectedStudentDetail.total_sessions} sessions attended
                      </span>
                    </div>

                    <div className="pt-1.5 border-t border-slate-200/60 flex items-center gap-1.5 text-[11px]">
                      {selectedStudentDetail.attendance_percentage >= 75.0 ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span className="text-emerald-700 font-semibold">Eligible for End-Semester Examinations (Above 75% requirement)</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="text-amber-700 font-semibold">Attendance Shortage (Below 75% requirement)</span>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="py-2 text-center text-slate-400">
                    <p className="font-semibold text-slate-600 text-xs">Not recorded yet</p>
                    <p className="text-[11px] mt-0.5">Teaching faculty has not marked attendance sessions for this course yet.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Internal Assessment Marks Section (Entered by Teaching Faculty) */}
            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Internal Assessment Marks (Faculty Entry)
              </h4>
              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-2.5">
                {selectedStudentDetail.internal_marks && selectedStudentDetail.internal_marks.obtained !== null ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 font-medium">Total Internal Marks:</span>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#E8F8F0] text-[#0F4C3A]">
                        {selectedStudentDetail.internal_marks.obtained} / {selectedStudentDetail.internal_marks.max} ({selectedStudentDetail.internal_marks.percentage}%)
                      </span>
                    </div>

                    {selectedStudentDetail.internal_marks.breakdown && selectedStudentDetail.internal_marks.breakdown.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/60 space-y-1.5">
                        <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider block">Component Breakdown</span>
                        <div className="divide-y divide-slate-200/50">
                          {selectedStudentDetail.internal_marks.breakdown.map((item, idx) => (
                            <div key={idx} className="py-1.5 flex items-center justify-between text-[11px]">
                              <div>
                                <p className="font-semibold text-slate-800">{item.title}</p>
                                <p className="text-[10px] text-slate-400">{item.assessment_type}</p>
                              </div>
                              <span className="font-mono font-bold text-slate-800">
                                {item.is_absent ? (
                                  <span className="text-rose-600 font-semibold">Absent</span>
                                ) : (
                                  `${item.marks_obtained !== null ? item.marks_obtained : 'Pending'} / ${item.max_marks}`
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-2 text-center text-slate-400">
                    <p className="font-semibold text-slate-600 text-xs">Not entered yet</p>
                    <p className="text-[11px] mt-0.5">Teaching faculty has not submitted internal marks for this course yet (zero dummy numbers).</p>
                  </div>
                )}
              </div>
            </div>

            {/* Contact Details (if available) */}
            {(selectedStudentDetail.email || selectedStudentDetail.phone) && (
              <div className="space-y-2 text-xs">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                  Contact Information
                </h4>
                <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100 space-y-1.5">
                  {selectedStudentDetail.email && (
                    <div className="flex items-center gap-2 text-slate-700">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{selectedStudentDetail.email}</span>
                    </div>
                  )}
                  {selectedStudentDetail.phone && (
                    <div className="flex items-center gap-2 text-slate-700">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{selectedStudentDetail.phone}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Footer Buttons (Read-Only) */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                onClick={() => setSelectedStudentDetail(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl transition"
              >
                Close
              </button>

              <button
                onClick={() => {
                  setSelectedStudentDetail(null);
                  navigate('/hod/students/profile', {
                    state: {
                      studentId: selectedStudentDetail.student_id,
                      student: selectedStudentDetail
                    }
                  });
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C3A] hover:bg-[#0c3c2e] rounded-xl transition shadow-xs"
              >
                <span>Open Full Student Dossier</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
