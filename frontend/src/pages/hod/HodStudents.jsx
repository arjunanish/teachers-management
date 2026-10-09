import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, 
  Calendar, 
  User, 
  ClipboardList, 
  GraduationCap, 
  BookOpen, 
  BookMarked, 
  ShieldAlert, 
  ArrowUpRight, 
  ArrowLeft, 
  Download, 
  CheckCircle2, 
  Edit3, 
  History, 
  FileText, 
  UploadCloud, 
  Plus, 
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';

export default function HodStudents() {
  const { user } = useAuth();

  // Navigation state:
  // null = 7-Card Hub (Landing Screen)
  // 'attendance' | 'profile' | 'internals' | 'results' | 'notes' | 'course-registration' | 'disciplinary'
  const [activeModule, setActiveModule] = useState(null);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [selectedBatch, setSelectedBatch] = useState(null);

  // Hub Screen Top Filters
  const [hubSearch, setHubSearch] = useState('');
  const [hubSemesterFilter, setHubSemesterFilter] = useState('ALL');

  // Inner Module Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState('2026-10-02');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Disciplinary Selected Row ID
  const [selectedDisciplinaryId, setSelectedDisciplinaryId] = useState('DR26006');

  // Backend state
  const [classes, setClasses] = useState([]);
  const [students, setStudents] = useState([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [selectedStudentModules, setSelectedStudentModules] = useState(null);
  const [modulesLoading, setModulesLoading] = useState(false);
  const [modulesError, setModulesError] = useState('');

  const deptCode = user?.department_code || user?.department?.code || 'DEPT';
  const deptName = user?.department_name || user?.department?.name || 'Department';

  // 1. Fetch authorized classes/batches for HOD department
  useEffect(() => {
    let isMounted = true;
    const loadClasses = async () => {
      try {
        setClassesLoading(true);
        const res = await (hodService.getClasses ? hodService.getClasses() : Promise.resolve([]));
        const list = Array.isArray(res) ? res : res?.results || [];
        if (isMounted) {
          setClasses(list);
          if (list.length > 0) {
            setSelectedBatch((currentBatch) => currentBatch || list[0]);
          }
        }
      } catch (err) {
        console.error('Failed to load classes:', err);
      } finally {
        if (isMounted) setClassesLoading(false);
      }
    };
    loadClasses();
    return () => { isMounted = false; };
  }, []);

  // 2. Fetch students when selected batch changes
  useEffect(() => {
    if (!selectedBatch?.id) return;
    let isMounted = true;

    const loadStudents = async () => {
      try {
        setStudentsLoading(true);
        const res = hodService.getStudentsByClass 
          ? await hodService.getStudentsByClass(selectedBatch.id) 
          : await hodService.getStudents({ class_id: selectedBatch.id });
        const list = Array.isArray(res) ? res : res?.results || [];
        if (isMounted) {
          setStudents(list);
          setCurrentPage(1);
        }
      } catch (err) {
        console.error('Failed to load students for batch:', err);
        if (isMounted) setStudents([]);
      } finally {
        if (isMounted) setStudentsLoading(false);
      }
    };

    loadStudents();
    return () => { isMounted = false; };
  }, [selectedBatch]);

  // 3. Fetch comprehensive modular details for the selected student
  useEffect(() => {
    const studentMasterId = 
      selectedStudent?.studentMasterId ||
      selectedStudent?.raw?.student?.id ||
      selectedStudent?.raw?.student_id ||
      selectedStudent?.raw?.id ||
      selectedStudent?.id;

    if (!studentMasterId) {
      setSelectedStudentModules(null);
      return;
    }

    let isMounted = true;
    setModulesLoading(true);
    setModulesError('');

    hodService.getStudentModules(studentMasterId)
      .then((data) => {
        if (isMounted && data) {
          setSelectedStudentModules(data);
        }
      })
      .catch((err) => {
        if (isMounted) {
          console.error('Failed to load student modules:', err);
          setModulesError(err.response?.data?.detail || 'Unable to load student modular record.');
        }
      })
      .finally(() => {
        if (isMounted) setModulesLoading(false);
      });

    return () => { isMounted = false; };
  }, [selectedStudent]);

  // Normalize real student objects (zero fabricated modulo calculations or dummy names)
  const studentRows = useMemo(() => {
    return students.map((s, idx) => {
      const studentObj = s.student && typeof s.student === 'object' ? s.student : s;
      const userObj = studentObj.user || s.user || {};
      const regNo = 
        s.roll_number || 
        studentObj.roll_number || 
        studentObj.admission_number || 
        s.admission_number || 
        '—';
      const fullName = 
        `${userObj.first_name || ''} ${userObj.last_name || ''}`.trim() || 
        studentObj.name || 
        userObj.username || 
        'Enrolled Student';
      const className = selectedBatch?.name || `${deptCode} Class`;
      const status = studentObj.academic_status || s.academic_status || s.status || 'Active';
      const studentMasterId = studentObj.id || s.student_id || s.id;

      return {
        id: studentMasterId,
        studentMasterId,
        enrollmentId: s.id,
        studentId: regNo,
        name: fullName,
        className,
        status: status === 'ACTIVE' ? 'Active' : status,
        time: s.time || s.arrival_time || '—',
        email: userObj.email || (userObj.username ? `${userObj.username.toLowerCase()}@campus.edu` : '—'),
        raw: s
      };
    });
  }, [students, selectedBatch, deptCode]);

  // Attendance metrics derived from real cohort roster
  const metrics = useMemo(() => {
    const total = studentRows.length;
    const present = studentRows.filter(r => r.status === 'Present' || r.status === 'Active').length;
    const absent = studentRows.filter(r => r.status === 'Absent').length;
    const late = studentRows.filter(r => r.status === 'Late').length;
    const rate = total > 0 ? (((present + late) / total) * 100).toFixed(2) : '0.00';
    return { total, present, absent, late, rate };
  }, [studentRows]);

  // Table filtering
  const filteredRows = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return studentRows.filter((r) => {
      const matchSearch = 
        !q || 
        r.name.toLowerCase().includes(q) || 
        r.studentId.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'ALL' || r.status.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [studentRows, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredRows.length / pageSize) || 1;
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage]);

  const studentCards = [
    { id: 'attendance', title: 'Attendance', description: 'View and manage attendance.', icon: Calendar },
    { id: 'profile', title: 'Profile', description: 'Student personal and academic details.', icon: User },
    { id: 'internals', title: 'Internals', description: 'Internal assessment marks.', icon: ClipboardList },
    { id: 'results', title: 'Results', description: 'Semester results.', icon: GraduationCap },
    { id: 'notes', title: 'Notes', description: 'Academic notes and materials.', icon: BookOpen },
    { id: 'course-registration', title: 'Course Registration', description: 'Registered courses.', icon: BookMarked },
    { id: 'disciplinary', title: 'Disciplinary', description: 'Disciplinary records.', icon: ShieldAlert }
  ];

  // Helper for student initials
  const getInitials = (name) => {
    if (!name || name === '—') return 'ST';
    return name.split(' ').filter(Boolean).map(p => p[0]).slice(0, 2).join('').toUpperCase();
  };

  // Nav tab buttons: Preserves selectedStudent across tabs in detail view
  const renderNavTabs = () => (
    <div className="flex items-center gap-1 overflow-x-auto pb-1 text-xs font-semibold border-b border-slate-100">
      {studentCards.map((tab) => {
        const isActive = activeModule === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveModule(tab.id)}
            className={`px-3.5 py-1.5 rounded-lg whitespace-nowrap transition-all ${
              isActive 
                ? 'bg-[#158074]/10 text-[#0f766e] font-bold border border-[#0f766e]/30' 
                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.title}
          </button>
        );
      })}
    </div>
  );

  // Student header banner
  const renderStudentHero = () => {
    if (!selectedStudent) return null;
    const prof = selectedStudentModules?.profile || {};
    return (
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-full bg-teal-50 text-[#0f766e] font-bold text-sm flex items-center justify-center shrink-0">
            {getInitials(prof.full_name || selectedStudent.name)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900 leading-snug">
                {prof.full_name || selectedStudent.name}
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                <span className="w-1 h-1 rounded-full bg-emerald-600"></span> {prof.academic_status || selectedStudent.status}
              </span>
            </div>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Roll/Reg: {prof.roll_number || prof.admission_number || selectedStudent.studentId} · {selectedBatch?.name || 'Class'} · {prof.department || deptName} · Sem {prof.semester || 1}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            type="button"
            onClick={() => setSelectedStudent(null)}
            className="px-3.5 py-1.5 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-semibold text-slate-700 transition flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Roster
          </button>
        </div>
      </div>
    );
  };

  // Reusable Roster Table for module overviews
  const renderCohortRoster = (actionLabel, onSelect) => (
    <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
      <div className="flex flex-col lg:flex-row items-center gap-2.5">
        <div className="relative flex-1 w-full">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
          <input
            type="text"
            placeholder="Search student name or ID"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            className="w-full pl-9 pr-3.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700"
          />
        </div>
        <div className="flex items-center gap-2 w-full lg:w-auto">
          <select 
            value={statusFilter} 
            onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }} 
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none"
          >
            <option value="ALL">Status - All</option>
            <option value="Active">Active</option>
            <option value="Present">Present</option>
            <option value="Absent">Absent</option>
            <option value="Late">Late</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs table-auto">
          <thead>
            <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
              <th className="pb-2.5">Student ID</th>
              <th className="pb-2.5">Student Name</th>
              <th className="pb-2.5">Class</th>
              <th className="pb-2.5">Status</th>
              <th className="pb-2.5 text-right pr-2">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium">
            {studentsLoading ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto text-teal-700 mb-1" />
                  Loading cohort roster...
                </td>
              </tr>
            ) : paginatedRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  No students found in this cohort.
                </td>
              </tr>
            ) : (
              paginatedRows.map((rec) => (
                <tr 
                  key={rec.id} 
                  onClick={() => onSelect(rec)}
                  className="hover:bg-slate-50/60 cursor-pointer transition-colors"
                >
                  <td className="py-2.5 font-mono text-[11px] text-slate-700">{rec.studentId}</td>
                  <td className="py-2.5 font-bold text-slate-900">{rec.name}</td>
                  <td className="py-2.5 text-slate-600">{rec.className}</td>
                  <td className="py-2.5 font-semibold">
                    <span className="text-emerald-600">
                      {rec.status}
                    </span>
                  </td>
                  <td className="py-2.5 text-right pr-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(rec);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0f766e] hover:underline"
                    >
                      {actionLabel} <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-400">
        <span>Showing {filteredRows.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filteredRows.length)} of {filteredRows.length} records</span>
        <div className="flex items-center gap-2">
          <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-200 rounded-lg text-slate-700 disabled:opacity-40 font-semibold text-[11px]">
            Previous
          </button>
          <span className="font-bold text-slate-800 text-[11px]">{currentPage} of {totalPages}</span>
          <button disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="px-3 py-1 border border-slate-200 rounded-lg text-slate-700 disabled:opacity-40 font-semibold text-[11px]">
            Next
          </button>
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // VIEW: 0. 7-CARD STUDENT HUB LANDING SCREEN
  // =========================================================================
  if (activeModule === null) {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col justify-start gap-4 pb-12">
        <div className="space-y-0.5 shrink-0">
          <p className="text-[10.5px] font-bold text-teal-700 uppercase tracking-wider">STUDENT MANAGEMENT</p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-tight">Students</h1>
          <p className="text-xs text-slate-500 font-normal">Manage student academic and administrative information.</p>
        </div>

        {/* Top Search & Dropdown Filter Bar */}
        <div className="bg-white rounded-2xl p-2.5 sm:p-3 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] shrink-0">
          <div className="flex flex-col lg:flex-row items-center gap-2">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                placeholder="Search student name or ID"
                value={hubSearch}
                onChange={(e) => setHubSearch(e.target.value)}
                className="w-full pl-9 pr-3.5 py-1.5 bg-slate-50/70 border border-slate-200/90 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-teal-700"
              />
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto">
              <select 
                value={selectedBatch?.id || ''} 
                onChange={(e) => {
                  const found = classes.find(c => String(c.id) === e.target.value);
                  if (found) setSelectedBatch(found);
                }} 
                className="px-3 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
              >
                {classes.map(c => <option key={c.id} value={c.id}>{c.name || `Year ${c.year_number}`}</option>)}
              </select>
              <select 
                value={hubSemesterFilter} 
                onChange={(e) => setHubSemesterFilter(e.target.value)} 
                className="px-3 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
              >
                <option value="ALL">Semester - All</option>
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
                <option value="3">Semester 3</option>
                <option value="4">Semester 4</option>
                <option value="5">Semester 5</option>
                <option value="6">Semester 6</option>
              </select>
              <select disabled className="px-3 pr-8 py-1.5 bg-slate-100 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-not-allowed">
                <option>{deptCode}</option>
              </select>
            </div>
          </div>
        </div>

        {/* 7 Interactive Student Module Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 xl:gap-4 shrink-0">
          {studentCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.id}
                onClick={() => {
                  setActiveModule(card.id);
                  setSelectedStudent(null); // CRITICAL: NEVER auto-select a student on entry
                }}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:shadow-md hover:border-teal-200/80 transition-all cursor-pointer flex flex-col justify-between group min-h-[125px]"
              >
                <div className="flex items-start justify-between">
                  <div className="w-10 h-10 rounded-2xl bg-[#ebf7f5] text-[#127a70] flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                    <Icon className="w-5 h-5 stroke-[1.8]" />
                  </div>
                  <div className="w-6 h-6 rounded-full bg-[#f2f6f5] text-[#127a70] flex items-center justify-center group-hover:bg-[#e4f1ef] transition-colors">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </div>
                </div>

                <div className="mt-3 space-y-0.5">
                  <h3 className="text-sm font-bold text-slate-900 group-hover:text-teal-900">
                    {card.title}
                  </h3>
                  <p className="text-[11px] leading-relaxed text-slate-400 font-normal">
                    {card.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 1. ATTENDANCE (OVERVIEW ROSTER FIRST -> THEN INDIVIDUAL DETAIL)
  // =========================================================================
  if (activeModule === 'attendance') {
    if (selectedStudent) {
      const att = selectedStudentModules?.attendance || {
        total_sessions: 0,
        attended_sessions: 0,
        percentage: 0.0,
        status_flag: 'NORMAL'
      };
      const totalDays = att.total_sessions || 0;
      const presentDays = att.attended_sessions || 0;
      const absentDays = Math.max(0, totalDays - presentDays);
      const lateDays = att.late_sessions || 0;
      const rate = att.percentage !== undefined ? Number(att.percentage).toFixed(2) : (totalDays > 0 ? (((presentDays + lateDays) / totalDays) * 100).toFixed(2) : '100.00');
      const isAboveReq = parseFloat(rate) >= 75.0;

      return (
        <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setSelectedStudent(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Today's Attendance
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Attendance Details</h2>
              <p className="text-xs text-slate-400 font-medium mt-0.5">Individual attendance record computed from class sessions</p>
            </div>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export report
            </button>
          </div>

          {renderNavTabs()}
          {renderStudentHero()}

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Total Working Days</span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">{totalDays}</h3>
              <p className="text-[10px] text-slate-400">Class sessions held</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Present Days</span>
              <h3 className="text-3xl font-black text-emerald-600 leading-none">{presentDays}</h3>
              <p className="text-[10px] text-slate-400">On-time attendance</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Absent Days</span>
              <h3 className="text-3xl font-black text-rose-600 leading-none">{absentDays}</h3>
              <p className="text-[10px] text-slate-400">Days not attended</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Late Days</span>
              <h3 className="text-3xl font-black text-amber-600 leading-none">{lateDays}</h3>
              <p className="text-[10px] text-slate-400">Included in attendance</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Overall Attendance Percentage</span>
              <h3 className="text-3xl font-black text-[#0f766e] leading-none">{rate}%</h3>
              <p className="text-[10px] text-slate-400">{presentDays + lateDays} attended / {totalDays} working days</p>
            </div>
          </div>

          <div className="bg-[#f0fdfa] border border-[#ccfbf1] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-bold text-[#134e4a]">
                {isAboveReq ? 'Above the 75% attendance requirement' : 'Below the 75% attendance requirement'}
              </h4>
              <p className="text-[11px] text-[#0f766e] font-medium mt-0.5">
                {isAboveReq ? `${(parseFloat(rate) - 75.0).toFixed(2)} percentage points above the minimum. No attendance shortage.` : 'Attendance shortage flagged. Action required.'}
              </p>
            </div>
            <div className="w-full sm:w-64 space-y-1">
              <div className="flex justify-between text-[11px] font-bold text-[#134e4a]">
                <span>Overall attendance</span>
                <span>{rate}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#ccfbf1] overflow-hidden">
                <div className="h-full rounded-full bg-[#0f766e]" style={{ width: `${Math.min(parseFloat(rate), 100)}%` }} />
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { setActiveModule(null); setSelectedStudent(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Today's Attendance</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Friday, 2 October 2026 · Review daily student attendance.</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <History className="w-3.5 h-3.5 text-slate-500" /> Attendance history
            </button>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>
          </div>
        </div>

        {renderNavTabs()}

        {/* Batch Pills */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 overflow-x-auto max-w-full">
            {classes.map((cls, idx) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => { setSelectedBatch(cls); setCurrentPage(1); }}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  selectedBatch?.id === cls.id
                    ? 'bg-[#0f766e] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cls.name || `Batch ${idx + 1}`}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-400 font-medium">
            Intake 2026–30 · Semester 1 · {selectedBatch?.name || `${deptCode} 1A`}
          </span>
        </div>

        {/* 5 Attendance Metric Cards */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Total Students</span>
            <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
            <p className="text-[10px] text-slate-400">{selectedBatch?.name || 'Batch 1'} · active enrollment</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Present</span>
            <h3 className="text-3xl font-black text-emerald-600 leading-none">{metrics.present}</h3>
            <p className="text-[10px] text-slate-400">On time today</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Absent</span>
            <h3 className="text-3xl font-black text-rose-600 leading-none">{metrics.absent}</h3>
            <p className="text-[10px] text-slate-400">No attendance recorded</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Late</span>
            <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.late}</h3>
            <p className="text-[10px] text-slate-400">Arrived after 9:00 AM</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Attendance Percentage</span>
            <h3 className="text-3xl font-black text-[#0f766e] leading-none">{metrics.rate}%</h3>
            <p className="text-[10px] text-slate-400">Present + Late / Total</p>
          </div>
        </div>

        {/* Table Card */}
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Student attendance</h3>
            <p className="text-[11px] text-slate-400">Daily register · {selectedBatch?.name || 'Batch 1'} · 2 October 2026</p>
          </div>

          <div className="flex flex-col lg:flex-row items-center gap-2.5">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                placeholder="Search student name or ID"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                className="w-full pl-9 pr-3.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700"
              />
            </div>
            <div className="flex items-center gap-2 w-full lg:w-auto">
              <select value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none">
                <option value="2026-10-02">2 October 2026</option>
              </select>
              <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }} className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none">
                <option value="ALL">Status - All</option>
                <option value="Active">Active</option>
                <option value="Present">Present</option>
                <option value="Absent">Absent</option>
                <option value="Late">Late</option>
              </select>
              <button onClick={() => setCurrentPage(1)} className="px-3.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50">
                Apply filters
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs table-auto">
              <thead>
                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                  <th className="pb-2.5">Student ID</th>
                  <th className="pb-2.5">Student Name</th>
                  <th className="pb-2.5">Class</th>
                  <th className="pb-2.5">Status</th>
                  <th className="pb-2.5">Time</th>
                  <th className="pb-2.5 text-right pr-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedRows.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 font-mono text-[11px] text-slate-700">{rec.studentId}</td>
                    <td className="py-2.5 font-bold text-slate-900">{rec.name}</td>
                    <td className="py-2.5 text-slate-600">{rec.className}</td>
                    <td className="py-2.5 font-semibold">
                      <span className={rec.status === 'Present' || rec.status === 'Active' ? 'text-emerald-600' : rec.status === 'Absent' ? 'text-rose-500' : 'text-amber-600'}>
                        {rec.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-slate-500 font-mono text-[11px]">{rec.time}</td>
                    <td className="py-2.5 text-right pr-2">
                      <button
                        type="button"
                        onClick={() => setSelectedStudent(rec)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0f766e] hover:underline"
                      >
                        View details <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-400">
            <span>Showing {filteredRows.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filteredRows.length)} of {filteredRows.length} records</span>
            <div className="flex items-center gap-2">
              <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-200 rounded-lg text-slate-700 disabled:opacity-40 font-semibold text-[11px]">
                Previous
              </button>
              <span className="font-bold text-slate-800 text-[11px]">{currentPage} of {totalPages}</span>
              <button disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="px-3 py-1 border border-slate-200 rounded-lg text-slate-700 disabled:opacity-40 font-semibold text-[11px]">
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 2. FULL COMPREHENSIVE PROFILE MODEL (MATCHES SCREENSHOT 3 & 21)
  // =========================================================================
  if (activeModule === 'profile') {
    if (selectedStudent) {
      const prof = selectedStudentModules?.profile || {};
      const studentObj = selectedStudent?.raw?.student || selectedStudent?.raw || {};

      return (
        <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
          <div className="flex items-center justify-between">
            <button onClick={() => setSelectedStudent(null)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Profile</h2>
              <p className="text-xs text-slate-400 font-medium mt-0.5">Personal details, guardian contacts and academic enrollment.</p>
            </div>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs self-start sm:self-auto">
              <Edit3 className="w-3.5 h-3.5" /> Edit profile
            </button>
          </div>

          {renderNavTabs()}

          {/* Search & Student Filter Bar */}
          <div className="bg-white rounded-2xl p-3 border border-slate-100 shadow-2xs flex flex-col lg:flex-row items-center gap-2">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                placeholder="Search student name or ID"
                defaultValue={selectedStudent?.name}
                className="w-full pl-9 pr-3.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none"
              />
            </div>
            <div className="flex items-center gap-2 w-full lg:w-auto text-xs font-semibold">
              <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl outline-none">
                <option>Batch - {selectedBatch?.name || 'Batch 1'}</option>
              </select>
              <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl outline-none">
                <option>Class - {selectedStudent?.className || `${deptCode} 1A`}</option>
              </select>
              <select 
                value={selectedStudent?.id} 
                onChange={(e) => {
                  const found = studentRows.find(s => s.id === e.target.value);
                  if (found) setSelectedStudent(found);
                }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
              >
                {studentRows.map(s => <option key={s.id} value={s.id}>{s.name} - {s.studentId}</option>)}
              </select>
            </div>
          </div>

          {/* Student Identity Card */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-50 text-[#0f766e] font-bold text-sm flex items-center justify-center shrink-0">
                {getInitials(prof.full_name || selectedStudent?.name)}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900 leading-snug">{prof.full_name || selectedStudent?.name}</h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                    <span className="w-1 h-1 rounded-full bg-emerald-600"></span> {prof.academic_status || selectedStudent?.status}
                  </span>
                </div>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  {deptCode} · 2024-27 batch · Semester 5 · Student ID: {prof.roll_number || prof.admission_number || selectedStudent?.studentId}
                </p>
                <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                  {prof.email || selectedStudent?.email} · +91 9895651123 · Mentor: Asst Prof. Rahma
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 transition">
                Add note
              </button>
              <button className="px-3 py-1.5 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-semibold transition">
                Edit profile
              </button>
            </div>
          </div>

          {/* 2-Column: Personal Information & Contact/Guardian */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
              <h4 className="text-xs font-bold text-slate-900">Personal information</h4>
              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Full name</span>
                  <span className="font-bold text-slate-800">{prof.full_name || selectedStudent?.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Student ID</span>
                  <span className="font-bold text-slate-800">{prof.roll_number || prof.admission_number || selectedStudent?.studentId}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Date of birth</span>
                  <span className="font-bold text-slate-800">{studentObj?.date_of_birth || '14 March 2006'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Gender</span>
                  <span className="font-bold text-slate-800">{studentObj?.gender || 'Male'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Nationality</span>
                  <span className="font-bold text-slate-800">Indian</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Home city</span>
                  <span className="font-bold text-slate-800">Thiruvananthapuram, Kerala</span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
              <h4 className="text-xs font-bold text-slate-900">Contact & guardian</h4>
              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Student email</span>
                  <span className="font-bold text-slate-800 truncate block">{prof.email || selectedStudent?.email}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Mobile</span>
                  <span className="font-bold text-slate-800">{studentObj?.phone_number || '+91 98765 43210'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Guardian name</span>
                  <span className="font-bold text-slate-800">{studentObj?.guardian_name || 'Reshmi V C'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Relationship</span>
                  <span className="font-bold text-slate-800">Mother</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Guardian mobile</span>
                  <span className="font-bold text-slate-800">+91 98465 44716</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Guardian email</span>
                  <span className="font-bold text-slate-800 truncate block">reshmivc@gmail.com</span>
                </div>
              </div>
            </div>
          </div>

          {/* Academic Enrollment Section */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-900">Academic enrollment</h4>
                <p className="text-[10.5px] text-slate-400">Current enrollment · Academic year 2026-27</p>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100">
                Enrollment verified
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Programme</span>
                <span className="font-bold text-slate-800">{prof.course || 'Bachelor of Computer Applications'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Department</span>
                <span className="font-bold text-slate-800">{prof.department || deptName}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Batch</span>
                <span className="font-bold text-slate-800">{selectedBatch?.name || 'Batch 1 - 2024-27'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Semester / Class</span>
                <span className="font-bold text-slate-800">Semester {prof.semester || 1} / {selectedBatch?.name || 'Class'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Admission date</span>
                <span className="font-bold text-slate-800">1 June 2026</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Admission reference</span>
                <span className="font-bold text-slate-800 font-mono">{prof.admission_number || studentObj?.admission_number || 'CHMM/2026/BCA/001'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Faculty advisor</span>
                <span className="font-bold text-slate-800">Ms. R. Lakshmi</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Registration status</span>
                <span className="font-bold text-slate-800">24 credits - Registered</span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Module overview: Profile List View
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { setActiveModule(null); setSelectedStudent(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        </div>

        <div>
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Student Profiles</h2>
          <p className="text-xs text-slate-400 font-medium mt-0.5">Select a student to view complete personal, contact, and enrollment records.</p>
        </div>

        {renderNavTabs()}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 overflow-x-auto max-w-full">
            {classes.map((cls, idx) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => { setSelectedBatch(cls); setCurrentPage(1); }}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  selectedBatch?.id === cls.id
                    ? 'bg-[#0f766e] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cls.name || `Batch ${idx + 1}`}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-400 font-medium">
            Cohort: {selectedBatch?.name || 'Class'} · {filteredRows.length} Enrolled Students
          </span>
        </div>

        {renderCohortRoster('View profile', (rec) => setSelectedStudent(rec))}
      </div>
    );
  }

  // =========================================================================
  // VIEW: 3. INTERNALS
  // =========================================================================
  if (activeModule === 'internals') {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { if (selectedStudent) setSelectedStudent(null); else setActiveModule(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedStudent ? 'Back to Internals List' : 'Back to Students'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Internals</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Review component marks and publish internal assessment totals.</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs">
              <CheckCircle2 className="w-3.5 h-3.5" /> Publish marks
            </button>
          </div>
        </div>

        {renderNavTabs()}
        {selectedStudent && renderStudentHero()}

        {/* Assessment context card */}
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold text-slate-900">Assessment context</h4>
              <p className="text-[11px] text-slate-400">Academic year 2026-27 · Internal assessment cycle 1</p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
              Unpublished
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1 text-xs">
            <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none">
              <option>{selectedBatch?.name || 'Batch 1 - 2026-30'}</option>
            </select>
            <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none">
              <option>Semester 1</option>
            </select>
            <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none">
              <option>BCA101 - Programming in Python</option>
            </select>
            <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none">
              <option>Class - {deptCode} 1A</option>
            </select>
          </div>
        </div>

        {/* Assessment Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Enrolled students</span>
            <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
            <p className="text-[10px] text-slate-400">{selectedBatch?.name || 'Batch 1'} · {deptCode} 1A</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Graded</span>
            <h3 className="text-3xl font-black text-emerald-600 leading-none">{metrics.present}</h3>
            <p className="text-[10px] text-slate-400">Ready for review</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Draft</span>
            <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.absent + metrics.late}</h3>
            <p className="text-[10px] text-slate-400">Pending completion</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Class average</span>
            <h3 className="text-3xl font-black text-[#0f766e] leading-none">16.2 / 20</h3>
            <p className="text-[10px] text-slate-400">Across graded records</p>
          </div>
        </div>

        {/* Assessment Marks Table */}
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Student assessment marks</h3>
              <p className="text-[11px] text-slate-400">Select a student row to review component marks before publishing.</p>
            </div>
            <button className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Save draft
            </button>
          </div>

          <table className="w-full text-left text-xs table-auto">
            <thead>
              <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                <th className="pb-2">Student / ID</th>
                <th className="pb-2">Test / 10</th>
                <th className="pb-2">Assignment / 5</th>
                <th className="pb-2">Attendance / 5</th>
                <th className="pb-2">Total / 20</th>
                <th className="pb-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {paginatedRows.map((r, i) => (
                <tr key={r.id} onClick={() => setSelectedStudent(r)} className="hover:bg-slate-50/60 cursor-pointer">
                  <td className="py-2.5">
                    <p className="font-bold text-slate-900">{r.name}</p>
                    <p className="font-mono text-[10.5px] text-slate-400">{r.studentId}</p>
                  </td>
                  <td className="py-2.5 font-mono text-slate-700">{i % 3 === 0 ? '9' : '8'}</td>
                  <td className="py-2.5 font-mono text-slate-700">4</td>
                  <td className="py-2.5 font-mono text-slate-700">{r.status === 'Present' ? '5' : '4'}</td>
                  <td className="py-2.5 font-mono font-bold text-slate-900">{i % 3 === 0 ? '18' : '16'}</td>
                  <td className="py-2.5">
                    <span className="text-[11px] font-bold text-emerald-600">Graded</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 4. RESULTS
  // =========================================================================
  if (activeModule === 'results') {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { if (selectedStudent) setSelectedStudent(null); else setActiveModule(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedStudent ? 'Back to Results List' : 'Back to Students'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Results</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Semester performance, course grades and provisional academic outcomes.</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs">
              <FileText className="w-3.5 h-3.5" /> Download statement
            </button>
          </div>
        </div>

        {renderNavTabs()}

        {selectedStudent ? (
          <>
            {renderStudentHero()}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Semester GPA</span>
                <h3 className="text-3xl font-black text-[#0f766e] leading-none">8.67 / 10</h3>
                <p className="text-[10px] text-slate-400">Provisional · credit-weighted</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Courses passed</span>
                <h3 className="text-3xl font-black text-slate-900 leading-none">6 / 6</h3>
                <p className="text-[10px] text-slate-400">In the current evaluation</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Credits registered</span>
                <h3 className="text-3xl font-black text-slate-900 leading-none">24</h3>
                <p className="text-[10px] text-slate-400">Final credit award pending</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Overall outcome</span>
                <h3 className="text-3xl font-black text-emerald-600 leading-none">Pass</h3>
                <p className="text-[10px] text-slate-400">Provisional assessment outcome</p>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Semester 1 course results</h4>
                  <p className="text-[11px] text-slate-400">Batch 1 · Marks out of 100 · 4 credits per course</p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                  Provisional results
                </span>
              </div>

              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2">Course / Code</th>
                    <th className="pb-2">Credits</th>
                    <th className="pb-2">Internal / 20</th>
                    <th className="pb-2">Total / 100</th>
                    <th className="pb-2">Grade / Points</th>
                    <th className="pb-2">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {[
                    { name: 'Programming in Python', code: 'BCA101', cred: 4, int: 18, tot: 87, gr: 'A+ / 9', res: 'Pass' },
                    { name: 'Discrete Mathematics', code: 'MAT111', cred: 4, int: 17, tot: 84, gr: 'A+ / 9', res: 'Pass' },
                    { name: 'Introduction to Statistics', code: 'STA112', cred: 4, int: 16, tot: 78, gr: 'A / 8', res: 'Pass' },
                    { name: 'Digital Literacy', code: 'MDC101', cred: 4, int: 18, tot: 82, gr: 'A+ / 9', res: 'Pass' },
                  ].map(c => (
                    <tr key={c.code}>
                      <td className="py-2.5">
                        <p className="font-bold text-slate-800">{c.name}</p>
                        <p className="font-mono text-[10px] text-slate-400">{c.code}</p>
                      </td>
                      <td className="py-2.5 text-slate-600">{c.cred}</td>
                      <td className="py-2.5 text-slate-600">{c.int}</td>
                      <td className="py-2.5 font-bold text-slate-800">{c.tot}</td>
                      <td className="py-2.5 font-semibold text-slate-800">{c.gr}</td>
                      <td className="py-2.5 font-bold text-emerald-600">{c.res}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Students List</h3>
            <table className="w-full text-left text-xs table-auto">
              <thead>
                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                  <th className="pb-2">Student ID</th>
                  <th className="pb-2">Student Name</th>
                  <th className="pb-2">Class</th>
                  <th className="pb-2 text-right pr-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedRows.map(r => (
                  <tr key={r.id}>
                    <td className="py-2.5 font-mono text-slate-600">{r.studentId}</td>
                    <td className="py-2.5 font-bold text-slate-900">{r.name}</td>
                    <td className="py-2.5 text-slate-600">{r.className}</td>
                    <td className="py-2.5 text-right pr-2">
                      <button onClick={() => setSelectedStudent(r)} className="text-[11px] font-bold text-[#0f766e] inline-flex items-center gap-1">
                        View result <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW: 5. NOTES
  // =========================================================================
  if (activeModule === 'notes') {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { if (selectedStudent) setSelectedStudent(null); else setActiveModule(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedStudent ? 'Back to Notes List' : 'Back to Students'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Notes</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Browse, manage and share academic notes and learning materials.</p>
          </div>
          <button className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs">
            <UploadCloud className="w-3.5 h-3.5" /> Upload material
          </button>
        </div>

        {renderNavTabs()}
        {selectedStudent && renderStudentHero()}

        <div className="bg-white rounded-2xl p-3 border border-slate-100 shadow-2xs flex flex-col sm:flex-row items-center gap-2">
          <div className="relative flex-1 w-full">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input type="text" placeholder="Search title, course or faculty" className="w-full pl-8.5 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none" />
          </div>
          <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none"><option>Subject - All</option></select>
          <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none"><option>Semester - 1</option></select>
          <select className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none"><option>File type - All</option></select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { title: 'Python functions & modules', sub: 'BCA101 - Programming in Python', type: 'PDF', fac: 'Ms. R. Lakshmi' },
            { title: 'Sets, relations & logic', sub: 'MAT111 - Discrete Mathematics', type: 'PDF', fac: 'Mr. S. Arun' },
            { title: 'Descriptive statistics', sub: 'STA112 - Introduction to Statistics', type: 'PPTX', fac: 'Ms. D. Meena' },
            { title: 'Spreadsheet practice workbook', sub: 'MDC101 - Digital Literacy', type: 'XLSX', fac: 'Mr. V. Hari' },
            { title: 'Academic writing essentials', sub: 'ENG101 - Communicative English', type: 'DOCX', fac: 'Ms. P. Neethu' },
            { title: 'Language & culture: Unit 2', sub: 'MAL101 - Malayalam: Language & Culture', type: 'PDF', fac: 'Dr. K. Suma' },
          ].map((item, idx) => (
            <div key={idx} className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600">{item.type}</span>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700">Published</span>
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900">{item.title}</h4>
                <p className="text-[11px] text-teal-700 font-medium">{item.sub}</p>
                <p className="text-[10px] text-slate-400 mt-1">{item.fac} · 2 Oct 2026</p>
              </div>
              <button className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200">
                <Download className="w-3.5 h-3.5 text-slate-500" /> Download
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW: 6. COURSE REGISTRATION
  // =========================================================================
  if (activeModule === 'course-registration') {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { if (selectedStudent) setSelectedStudent(null); else setActiveModule(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedStudent ? 'Back to Course Registrations' : 'Back to Students'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Course Registration</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Review Minor and MDC papers registered by the selected student.</p>
          </div>
        </div>

        {renderNavTabs()}

        {selectedStudent ? (
          <>
            {renderStudentHero()}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Active registrations</span>
                <h3 className="text-3xl font-black text-slate-900 leading-none">{selectedStudentModules?.course_registration?.length ?? '—'}</h3>
                <p className="text-[10px] text-slate-400">Registered basket papers</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1 col-span-1 md:col-span-3">
                <span className="text-[11px] font-medium text-slate-400 block">Selected student</span>
                <h3 className="text-lg font-black text-[#0f766e] leading-tight">{selectedStudent?.name || 'Select a student'}</h3>
                <p className="text-[10px] text-slate-400">{selectedStudent?.studentId || ''}</p>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Registered courses</h4>
                  <p className="text-[11px] text-slate-400">Actual Minor and MDC registrations for the selected student.</p>
                </div>
              </div>

              {modulesError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{modulesError}</p>}
              {modulesLoading ? (
                <p className="py-8 text-center text-xs text-slate-500">Loading registrations…</p>
              ) : selectedStudentModules?.course_registration?.length ? (
                <table className="w-full text-left text-xs table-auto">
                  <thead>
                    <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="pb-2">Paper type</th>
                      <th className="pb-2">Subject / Code</th>
                      <th className="pb-2">Credits</th>
                      <th className="pb-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {selectedStudentModules.course_registration.map((registration) => (
                      <tr key={`${registration.code}-${registration.paper_type}`}>
                        <td className="py-2.5 font-bold text-slate-700">{registration.paper_type}</td>
                        <td className="py-2.5">
                          <p className="font-bold text-slate-900">{registration.name}</p>
                          <p className="font-mono text-[10px] text-slate-400">{registration.code}</p>
                        </td>
                        <td className="py-2.5 text-slate-600">{registration.credits}</td>
                        <td className="py-2.5 font-semibold text-emerald-600">{registration.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="py-8 text-center text-xs text-slate-500">
                  {selectedStudent ? 'No active Minor or MDC registrations for this student.' : 'Select a student to view course registrations.'}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Students List</h3>
            <table className="w-full text-left text-xs table-auto">
              <thead>
                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                  <th className="pb-2">Student ID</th>
                  <th className="pb-2">Student Name</th>
                  <th className="pb-2">Class</th>
                  <th className="pb-2 text-right pr-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedRows.map(r => (
                  <tr key={r.id}>
                    <td className="py-2.5 font-mono text-slate-600">{r.studentId}</td>
                    <td className="py-2.5 font-bold text-slate-900">{r.name}</td>
                    <td className="py-2.5 text-slate-600">{r.className}</td>
                    <td className="py-2.5 text-right pr-2">
                      <button onClick={() => setSelectedStudent(r)} className="text-[11px] font-bold text-[#0f766e] inline-flex items-center gap-1">
                        View course <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW: 7. DISCIPLINARY
  // =========================================================================
  if (activeModule === 'disciplinary') {
    return (
      <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12">
        <div className="flex items-center justify-between">
          <button onClick={() => { if (selectedStudent) setSelectedStudent(null); else setActiveModule(null); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedStudent ? 'Back to Disciplinary List' : 'Back to Students'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Disciplinary</h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">Manage student conduct records, follow-ups and documented resolutions.</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>
            <button className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs">
              <Plus className="w-3.5 h-3.5" /> Add record
            </button>
          </div>
        </div>

        {renderNavTabs()}
        {selectedStudent && renderStudentHero()}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Total records</span>
            <h3 className="text-3xl font-black text-slate-900 leading-none">6</h3>
            <p className="text-[10px] text-slate-400">Academic year 2026-27</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Open</span>
            <h3 className="text-3xl font-black text-amber-600 leading-none">2</h3>
            <p className="text-[10px] text-slate-400">Follow-up required</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">In review</span>
            <h3 className="text-3xl font-black text-sky-600 leading-none">1</h3>
            <p className="text-[10px] text-slate-400">Awaiting advisor review</p>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-xs space-y-1">
            <span className="text-[11px] font-medium text-slate-400 block">Resolved</span>
            <h3 className="text-3xl font-black text-emerald-600 leading-none">3</h3>
            <p className="text-[10px] text-slate-400">Resolution documented</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Conduct records</h3>
          <table className="w-full text-left text-xs table-auto">
            <thead>
              <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                <th className="pb-2">Incident Date</th>
                <th className="pb-2">Student / ID</th>
                <th className="pb-2">Category</th>
                <th className="pb-2">Severity</th>
                <th className="pb-2">Status</th>
                <th className="pb-2 text-right pr-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {[
                { id: 'DR26006', date: '28 Sep 2026', name: 'Ananya Nair', reg: 'BCA26001', cat: 'Library policy', sev: 'Low', st: 'Resolved' },
                { id: 'DR26007', date: '25 Sep 2026', name: 'Fahad Ali', reg: 'BCA26004', cat: 'Classroom conduct', sev: 'Low', st: 'Open' },
                { id: 'DR26008', date: '22 Sep 2026', name: 'Kevin Thomas', reg: 'BCA25009', cat: 'Lab policy', sev: 'Moderate', st: 'In review' },
              ].map(rec => (
                <tr key={rec.id} onClick={() => setSelectedDisciplinaryId(rec.id)} className="hover:bg-slate-50/60 cursor-pointer">
                  <td className="py-2.5 text-slate-600">{rec.date}</td>
                  <td className="py-2.5">
                    <p className="font-bold text-slate-900">{rec.name}</p>
                    <p className="font-mono text-[10px] text-slate-400">{rec.reg}</p>
                  </td>
                  <td className="py-2.5 text-slate-700">{rec.cat}</td>
                  <td className="py-2.5 font-semibold text-slate-700">{rec.sev}</td>
                  <td className="py-2.5 font-bold">
                    <span className={rec.st === 'Resolved' ? 'text-emerald-600' : rec.st === 'Open' ? 'text-amber-600' : 'text-sky-600'}>
                      {rec.st}
                    </span>
                  </td>
                  <td className="py-2.5 text-right pr-2">
                    <span className="text-[11px] font-bold text-[#0f766e]">
                      {selectedDisciplinaryId === rec.id ? 'Selected ↗' : 'View record ↗'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900">Selected record · {selectedDisciplinaryId}</h4>
              <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700">Resolved</span>
            </div>
            <p className="text-xs text-slate-400 font-medium">Ananya Nair · BCA26001 · Batch 1 - BCA 1A</p>
            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Incident date</span>
                <span className="font-bold text-slate-800">28 September 2026</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Category / Severity</span>
                <span className="font-bold text-slate-800">Library policy / Low</span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
            <h4 className="text-xs font-bold text-slate-900">Resolution & follow-up</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              Book returned and library record updated. The student acknowledged the renewal policy. No further action or academic restriction is required.
            </p>
            <div className="p-2.5 bg-emerald-50 text-emerald-800 rounded-xl text-[11px] font-bold">
              Follow-up complete - Student notified 30 September 2026 - No pending tasks
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}