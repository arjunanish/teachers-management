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
  TrendingUp,
  ArrowLeftRight,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';
import { useHodStream } from '../../../context/HodStreamContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';

export default function HodStudents({ department = null, onSelectModule = null }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const { isEnglishDept, activeCourse, activeStream, streamLabel } = hodStream || {};

  const [governanceBatches, setGovernanceBatches] = useState([]);
  const [courseBaskets, setCourseBaskets] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [loading, setLoading] = useState(true);

  const deptCode =
    department?.department_code ||
    hodStream?.departmentCode ||
    user?.department_code ||
    user?.department?.code ||
    'DEPT';
  const deptName =
    department?.department_name ||
    hodStream?.departmentName ||
    user?.department_name ||
    '';
  const hodAcademicLevel = String(
    department?.academic_level || hodStream?.academicLevel || user?.academic_level || 'UG'
  ).toUpperCase();
  const isPgHod = hodAcademicLevel === 'PG';
  const isMbaPg = isMbaPgContext({
    user,
    stream: hodStream,
    contextData: {
      academic_level: hodAcademicLevel,
      department_code: deptCode,
      department_name: deptName,
    },
  });

  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      try {
        setLoading(true);
        const [govRes, basketsRes] = await Promise.all([
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService
            .getCourseBaskets({
              is_active: true,
              ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
              ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
            })
            .catch(() => []),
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
  }, [isEnglishDept, activeCourse?.id, activeStream]);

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

  // Resolve matching academic_class ID for the chosen Batch + Semester (+ Stream)
  const activeClassId = useMemo(() => {
    if (!selectedBatch || !selectedSemester) return '';
    const matches = courseBaskets.filter((b) => {
      const bBatch = b.admission_batch || b.academic_year_name;
      return bBatch === selectedBatch && String(b.semester_number) === String(selectedSemester);
    });
    const streamMatched =
      isEnglishDept && activeCourse?.code
        ? matches.find(
            (b) =>
              String(b.course_code || '').toUpperCase() ===
                String(activeCourse.code || '').toUpperCase() ||
              String(b.course_name || '').toLowerCase() ===
                String(activeCourse.name || '').toLowerCase()
          ) || matches[0]
        : matches[0];
    const match = streamMatched || null;
    return match ? String(match.academic_class || match.academic_class_id || match.id) : '';
  }, [selectedBatch, selectedSemester, courseBaskets, isEnglishDept, activeCourse?.code, activeCourse?.name]);

  const resolveStudyYearLabel = (sem) => {
    const n = Number(sem);
    if (!n) return '';
    if (n <= 2) return '1st Year';
    if (n <= 4) return '2nd Year';
    if (n <= 6) return '3rd Year';
    return '4th Year';
  };

  const handleOpenModule = (cardPath, cardId) => {
    if (typeof onSelectModule === 'function') {
      onSelectModule(cardId, {
        classId: activeClassId,
        batch: selectedBatch,
        semester: selectedSemester,
      });
      return;
    }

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
    {
      id: 'progress-report',
      title: 'Progress Report',
      description: 'View semester-wise timetable-style square boxes of internal marks per student.',
      icon: TrendingUp,
      path: '/hod/students/progress-report',
    },
    ...(isMbaPg
      ? [
          {
            id: 'mba-track-roster',
            title: 'Inter-Dept. Track & Minor Roster',
            description: 'View specialization track student lists and cross-track Minor allocations.',
            icon: ArrowLeftRight,
            path: '/hod/inter-dept-students',
          },
        ]
      : isPgHod
      ? []
      : [
          {
            id: 'external-inter-dept',
            title: 'External / Inter-Department',
            description: 'Track incoming and outgoing Minor & MDC cross-department students.',
            icon: ArrowLeftRight,
            path: '/hod/students/external-inter-dept',
          },
        ]),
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
              onClick={() => handleOpenModule(card.path, card.id)}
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
    </div>
  );
}