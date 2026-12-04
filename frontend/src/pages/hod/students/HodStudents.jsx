import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  User,
  ClipboardList,
  GraduationCap,
  BookOpen,
  BookMarked,
  ShieldAlert,
  ArrowUpRight,
  Loader2,
  Layers,
  ShieldCheck,
  Eye,
  X,
  Search,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';
import MarksResultSheet from '../../../components/marks/MarksResultSheet';

export default function HodStudents() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [governanceBatches, setGovernanceBatches] = useState([]);
  const [courseBaskets, setCourseBaskets] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [loading, setLoading] = useState(true);
  const [classStudents, setClassStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [resultModalStudent, setResultModalStudent] = useState(null);

  const deptCode = user?.department_code || user?.department?.code || 'BCA';

  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      try {
        setLoading(true);
        const [govRes, basketsRes] = await Promise.all([
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService.getCourseBaskets({ is_active: true }).catch(() => []),
        ]);

        if (!isMounted) return;

        const govList = Array.isArray(govRes) ? govRes : [];
        const basketList = Array.isArray(basketsRes)
          ? basketsRes
          : Array.isArray(basketsRes?.results)
          ? basketsRes.results
          : [];

        setGovernanceBatches(govList);
        setCourseBaskets(basketList);

        if (govList.length > 0) {
          setSelectedBatch(govList[0].name);
          const sems = govList[0].enabled_semesters || [];
          if (sems.length > 0) {
            setSelectedSemester(String(sems[0]));
          }
        } else {
          const validBaskets = basketList.filter((b) => {
            const bName = b.admission_batch || b.academic_year_name;
            return bName && bName !== 'College Level';
          });
          if (validBaskets.length > 0) {
            const firstBatch = validBaskets[0].admission_batch || validBaskets[0].academic_year_name;
            setSelectedBatch(firstBatch);
            setSelectedSemester(String(validBaskets[0].semester_number || ''));
          } else {
            setSelectedBatch('');
            setSelectedSemester('');
          }
        }
      } catch (err) {
        console.error('Failed to load Admin-enabled governance:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    fetchData();
    return () => {
      isMounted = false;
    };
  }, []);

  // Available Admin-enabled Batches (with active CourseBasket fallback)
  const availableBatches = useMemo(() => {
    const batchSet = new Set();
    governanceBatches.forEach((b) => {
      if (b?.name) batchSet.add(b.name);
    });
    courseBaskets.forEach((b) => {
      const name = b.admission_batch || b.academic_year_name;
      if (name && name !== 'College Level') batchSet.add(name);
    });
    return Array.from(batchSet);
  }, [governanceBatches, courseBaskets]);

  // Available Enabled Semesters for the chosen Batch
  const availableSemesters = useMemo(() => {
    if (!selectedBatch) return [];

    const gov = governanceBatches.find((b) => b.name === selectedBatch);
    if (gov && Array.isArray(gov.enabled_semesters) && gov.enabled_semesters.length > 0) {
      return [...gov.enabled_semesters].map(Number).sort((a, b) => a - b);
    }

    const semSet = new Set();
    courseBaskets.forEach((b) => {
      const name = b.admission_batch || b.academic_year_name;
      if (name === selectedBatch && b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });
    return Array.from(semSet).sort((a, b) => a - b);
  }, [selectedBatch, governanceBatches, courseBaskets]);

  // Keep selectedSemester valid whenever selectedBatch changes
  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  // Resolve matching academic_class ID for the chosen Batch + Semester
  const activeClassId = useMemo(() => {
    if (!selectedBatch || !selectedSemester) return '';
    const match = courseBaskets.find((b) => {
      const bBatch = b.admission_batch || b.academic_year_name;
      return bBatch === selectedBatch && String(b.semester_number) === String(selectedSemester);
    });
    return match ? String(match.academic_class || match.academic_class_id || match.id) : '';
  }, [selectedBatch, selectedSemester, courseBaskets]);

  useEffect(() => {
    if (!activeClassId) {
      setClassStudents([]);
      return;
    }
    let mounted = true;
    setStudentsLoading(true);
    hodService
      .getStudentsByClass(activeClassId)
      .then((res) => {
        if (!mounted) return;
        const list = Array.isArray(res) ? res : res?.results || res?.students || [];
        setClassStudents(list);
      })
      .catch(() => {
        if (mounted) setClassStudents([]);
      })
      .finally(() => {
        if (mounted) setStudentsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeClassId]);

  const filteredClassStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return classStudents;
    return classStudents.filter((s) => {
      const name = (s.name || `${s.first_name || ''} ${s.last_name || ''}`).toLowerCase();
      const roll = String(s.roll_number || s.admission_number || s.studentId || '').toLowerCase();
      return name.includes(q) || roll.includes(q);
    });
  }, [classStudents, studentSearch]);

  const resolveStudyYearLabel = (sem) => {
    const n = Number(sem);
    if (!n) return '';
    if (n <= 2) return '1st Year';
    if (n <= 4) return '2nd Year';
    if (n <= 6) return '3rd Year';
    return '4th Year';
  };

  const handleOpenModule = (cardPath) => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (activeClassId) params.set('classId', activeClassId);
    const qs = params.toString();

    navigate(qs ? `${cardPath}?${qs}` : cardPath, {
      state: {
        classId: activeClassId,
        batch: selectedBatch,
        semester: selectedSemester,
      },
    });
  };

  const studentCards = [
    {
      id: 'attendance',
      title: 'Attendance',
      description: 'View daily attendance and shortage flags across cohorts.',
      icon: Calendar,
      path: '/hod/students/attendance',
    },
    {
      id: 'profile',
      title: 'Profile',
      description: 'Personal details, guardian contacts, and academic enrollment.',
      icon: User,
      path: '/hod/students/profile',
    },
    {
      id: 'course-registration',
      title: 'Course Registration',
      description: 'Check Minor, MDC and Core basket paper allocation status.',
      icon: BookMarked,
      path: '/hod/students/course-registration',
    },
    {
      id: 'notes',
      title: 'Notes & Materials',
      description: 'Study materials and PDFs uploaded by teachers for curriculum papers.',
      icon: BookOpen,
      path: '/hod/students/notes',
    },
    {
      id: 'internals',
      title: 'Internals',
      description: 'Internal assessment component marks and publication status.',
      icon: ClipboardList,
      path: '/hod/students/internals',
    },
    {
      id: 'results',
      title: 'Results',
      description: 'Semester GPA, provisional marks, and overall pass/fail status.',
      icon: GraduationCap,
      path: '/hod/students/results',
    },
    {
      id: 'disciplinary',
      title: 'Disciplinary',
      description: 'Documented student conduct records and resolutions.',
      icon: ShieldAlert,
      path: '/hod/students/disciplinary',
    },
  ];

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col justify-start gap-4 pb-12 font-sans px-3 sm:px-0">
      <div className="space-y-0.5 shrink-0">
        <p className="text-[10.5px] font-bold text-teal-700 uppercase tracking-wider">
          ACADEMIC MANAGEMENT · DEPARTMENT OF {deptCode}
        </p>
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-tight">
          Students Hub
        </h1>
        <p className="text-xs text-slate-500 font-normal">
          Select an Admin-enabled Batch and Semester to inspect student records, attendance, and learning materials.
        </p>
      </div>

      {/* Top Two-Dropdown Filter Bar (Batch -> Enabled Semesters) */}
      <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 shadow-2xs shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-3 w-full lg:w-auto">
          {/* 1. Admission Batch Dropdown */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
            <label className="text-xs font-bold text-slate-600 whitespace-nowrap flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-teal-700" />
              <span>Admission Batch:</span>
            </label>
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              disabled={loading || availableBatches.length === 0}
              className="w-full sm:w-44 px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-60"
            >
              {availableBatches.length === 0 ? (
                <option value="">No Active Batches</option>
              ) : (
                availableBatches.map((batchName) => (
                  <option key={batchName} value={batchName}>
                    {batchName} Batch
                  </option>
                ))
              )}
            </select>
          </div>

          {/* 2. Admin-Enabled Semester Dropdown */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
            <label className="text-xs font-bold text-slate-600 whitespace-nowrap flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-teal-700" />
              <span>Enabled Semester:</span>
            </label>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              disabled={loading || availableSemesters.length === 0}
              className="w-full sm:w-52 px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-60"
            >
              {availableSemesters.length === 0 ? (
                <option value="">No Semesters Enabled</option>
              ) : (
                availableSemesters.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem} ({resolveStudyYearLabel(sem)})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between lg:justify-end gap-3 text-xs text-slate-500">
          {loading ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-teal-700">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Syncing governance...
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
              <ShieldCheck className="w-3.5 h-3.5" />
              {availableSemesters.length} Active Semester{availableSemesters.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>

      {/* 7 Interactive Student Module Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 xl:gap-4 shrink-0">
        {studentCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.id}
              onClick={() => handleOpenModule(card.path)}
              className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:shadow-md hover:border-teal-300 transition-all cursor-pointer flex flex-col justify-between group min-h-[135px]"
            >
              <div className="flex items-start justify-between">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                  <Icon className="w-5 h-5 stroke-[1.8]" />
                </div>
                <div className="w-6 h-6 rounded-full bg-slate-100 text-teal-700 flex items-center justify-center group-hover:bg-teal-700 group-hover:text-white transition-colors">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </div>
              </div>

              <div className="mt-4 space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 group-hover:text-teal-800 transition">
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

      {/* Inline Department Student Results Section */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden shrink-0">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-slate-900">
              Department Student Results ({deptCode} · {selectedBatch || 'Cohort'} · Sem {selectedSemester || '—'})
            </h2>
            <p className="text-[11px] text-slate-500">
              View live FYUGP CCA &amp; ESE result sheets directly from the department roster
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Search student name or roll no..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:border-teal-700"
            />
          </div>
        </div>

        {studentsLoading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Loading cohort students...</span>
          </div>
        ) : filteredClassStudents.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400 font-medium">
            No students found for the selected batch and semester.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-500 uppercase sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Roll No</th>
                  <th className="py-2.5 px-4">Student Name</th>
                  <th className="py-2.5 px-4">Admission No</th>
                  <th className="py-2.5 px-4 text-right">Result Sheet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClassStudents.map((st, idx) => {
                  const fullName =
                    st.name || `${st.first_name || ''} ${st.last_name || ''}`.trim() || `Student ${idx + 1}`;
                  const admNo = st.admission_number || st.studentId || '—';
                  const targetId = st.student_id || st.uuid || st.id || admNo;
                  return (
                    <tr key={targetId || idx} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-700">
                        {st.roll_number || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-bold text-slate-900">{fullName}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{admNo}</td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setResultModalStudent({
                              id: targetId,
                              name: fullName,
                              roll: st.roll_number || admNo,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-[11px] font-bold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View Result</span>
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

      {resultModalStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-slate-50 rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {resultModalStudent.name} — FYUGP Result Sheet
                </h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  {resultModalStudent.roll} · Department {deptCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResultModalStudent(null)}
                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label="Close result sheet"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto">
              <MarksResultSheet
                studentId={resultModalStudent.id}
                initialSemester={selectedSemester || ''}
                initialSubjectId="ALL"
                allowSubjectFilter={true}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}