import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  CalendarCheck,
  BookOpen,
  Users,
  Award,
  FileSpreadsheet,
  FileText,
  Banknote,
  ShieldAlert,
  Building2,
  Calendar,
  Layers,
  Eye,
  RefreshCw,
  AlertCircle,
  Loader2,
  ArrowLeft,
  ArrowUpRight,
  ArrowLeftRight,
  LayoutGrid,
  TrendingUp,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import PrincipalHodScopeProvider from '../../components/principal/dept/PrincipalHodScopeProvider';
import HodStudentAttendance from '../hod/students/HodStudentAttendance';
import HodStudentCourseRegistration from '../hod/students/HodStudentCourseRegistration';
import HodStudentProfile from '../hod/students/HodStudentProfile';
import HodStudentResults from '../hod/students/HodStudentResults';
import HodStudentInternals from '../hod/students/HodStudentInternals';
import HodStudentNotes from '../hod/students/HodStudentNotes';
import TeacherFine from '../class_teacher/TeacherFine';
import HodStudentDisciplinary from '../hod/students/HodStudentDisciplinary';
import ProgressReportExplorer from '../../components/progress/ProgressReportExplorer';
import InterDepartmentStudentsExplorer from '../../components/students/InterDepartmentStudentsExplorer';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import MbaProgressReportExplorer from '../pg/mba/principal/MbaProgressReportExplorer';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import McaProgressReportExplorer from '../pg/mca/principal/McaProgressReportExplorer';

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

function normalizeLevel(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
}

function inferDeptLevel(dept) {
  const explicit = normalizeLevel(dept?.academic_level || dept?.level || dept?.track);
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
}

const STUDENT_MODULE_CARDS = [
  {
    key: 'attendance',
    title: 'Attendance',
    description: 'View daily registers, subject-wise, and period-wise student attendance.',
    pgDescription: 'View daily registers, subject-wise, and period-wise student attendance (6 Periods/Day).',
    icon: CalendarCheck,
    levels: ['UG', 'PG'],
  },
  {
    key: 'profile',
    title: 'Student Profile',
    description: 'Inspect student dossiers, guardian contacts, and academic enrollment.',
    icon: Users,
    levels: ['UG', 'PG'],
  },
  {
    key: 'results',
    title: 'Result',
    description: 'Review semester results, GPA, provisional marks, and pass/fail status.',
    pgDescription: 'Review semester results, GPA, provisional marks, and PG-150 Marks Scheme.',
    icon: Award,
    levels: ['UG', 'PG'],
  },
  {
    key: 'course-registration',
    title: 'Course Registration',
    description: 'Audit Core, Minor, MDC, Language, and Elective paper enrollments.',
    pgDescription: 'Audit Core, Elective, and Specialization paper enrollments.',
    icon: BookOpen,
    levels: ['UG', 'PG'],
  },
  {
    key: 'internals',
    title: 'Internal',
    description: 'Inspect CCA component marks and internal assessment publication status.',
    pgDescription: 'Inspect internal marks components and continuous assessment status.',
    icon: FileSpreadsheet,
    levels: ['UG', 'PG'],
  },
  {
    key: 'progress-report',
    title: 'Progress Report',
    description: 'View semester-wise timetable-style square boxes of internal marks per student.',
    pgDescription: 'View semester-wise timetable-style square boxes of internal marks per student (PG Scheme).',
    icon: TrendingUp,
    levels: ['UG', 'PG'],
  },
  {
    key: 'notes',
    title: 'Notes',
    description: 'Browse study materials and PDFs uploaded for the selected semester.',
    icon: FileText,
    levels: ['UG', 'PG'],
  },
  {
    key: 'fine',
    title: 'Fine',
    description: 'Track student fines issued, paid receipts, and outstanding dues.',
    icon: Banknote,
    levels: ['UG', 'PG'],
  },
  {
    key: 'disciplinary',
    title: 'Disciplinary',
    description: 'View documented student conduct records, severity, and resolutions.',
    icon: ShieldAlert,
    levels: ['UG', 'PG'],
  },
  {
    key: 'external-inter-dept',
    title: 'External / Inter-Department',
    description: 'Track incoming and outgoing Minor & MDC cross-department students.',
    icon: ArrowLeftRight,
    levels: ['UG'],
  },
];

export default function PrincipalStudentsManagement({ academicYear = '2026-27' }) {
  const [academicLevel, setAcademicLevel] = useState('UG');
  const [allDepartments, setAllDepartments] = useState([]);
  const [years, setYears] = useState([]);

  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [selectedYearKey, setSelectedYearKey] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [activeModule, setActiveModule] = useState(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [loadingYears, setLoadingYears] = useState(false);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const deptYearsCacheRef = useRef({});
  const selectedDeptIdRef = useRef('');
  const activeDeptRequestRef = useRef(0);

  useEffect(() => {
    selectedDeptIdRef.current = selectedDeptId;
  }, [selectedDeptId]);

  const visibleModuleCards = useMemo(
    () => STUDENT_MODULE_CARDS.filter((card) => card.levels.includes(academicLevel)),
    [academicLevel]
  );

  const departments = useMemo(
    () => allDepartments.filter((d) => inferDeptLevel(d) === academicLevel),
    [allDepartments, academicLevel]
  );

  const applyYearAndSemesterSelection = useCallback((yearList, preferredCurrentKey = '') => {
    setYears(yearList);

    setSelectedYearKey((prevYearKey) => {
      const matchedYear =
        yearList.find((y) => String(y.key) === String(prevYearKey)) ||
        yearList.find((y) => String(y.key) === String(preferredCurrentKey)) ||
        yearList.find((y) => y.is_current) ||
        yearList[0] ||
        null;

      const nextYearKey = matchedYear ? String(matchedYear.key) : '';
      const semList = Array.isArray(matchedYear?.semesters) ? matchedYear.semesters : [];

      setSelectedSemester((prevSem) => {
        const matchedSem =
          semList.find((s) => String(s.semester_number) === String(prevSem)) ||
          semList.find((s) => s.is_current) ||
          semList[0] ||
          null;
        return matchedSem ? String(matchedSem.semester_number) : '';
      });

      return nextYearKey;
    });
  }, []);

  const loadDepartmentOptions = useCallback(
    async (deptId, level, { force = false } = {}) => {
      if (!deptId) {
        setYears([]);
        setSelectedYearKey('');
        setSelectedSemester('');
        return;
      }
      const cacheKey = `${academicYear}:${level}:${deptId}`;
      if (!force && deptYearsCacheRef.current[cacheKey]) {
        const cached = deptYearsCacheRef.current[cacheKey];
        applyYearAndSemesterSelection(cached.years, cached.current_year_key);
        return;
      }

      const reqId = ++activeDeptRequestRef.current;
      try {
        setLoadingYears(true);
        setError('');
        const scopedData = await principalService
          .getFacultyFilterOptions({
            department_id: deptId,
            academic_level: level,
            academic_year: academicYear,
          })
          .catch(() =>
            principalService.getFacultyFilterOptions({ department_id: deptId })
          );
        if (reqId !== activeDeptRequestRef.current) return;

        const scopedYears = Array.isArray(scopedData?.years) ? scopedData.years : [];
        const currentKey = scopedData?.current_year_key || '';
        deptYearsCacheRef.current[cacheKey] = {
          years: scopedYears,
          current_year_key: currentKey,
        };
        applyYearAndSemesterSelection(scopedYears, currentKey);
      } catch (err) {
        if (reqId !== activeDeptRequestRef.current) return;
        console.error('Failed to load department year/semester options:', err);
        setError(err?.response?.data?.detail || 'Failed to load year and semester options.');
      } finally {
        if (reqId === activeDeptRequestRef.current) {
          setLoadingYears(false);
        }
      }
    },
    [applyYearAndSemesterSelection, academicYear]
  );

  useEffect(() => {
    let mounted = true;
    const initFilters = async () => {
      try {
        setInitialLoading(true);
        setError('');
        const data = await principalService
          .getFacultyFilterOptions({ academic_year: academicYear })
          .catch(() => principalService.getFacultyFilterOptions());
        if (!mounted) return;

        const deptList = Array.isArray(data?.departments) ? data.departments : [];
        setAllDepartments(deptList);
      } catch (err) {
        if (!mounted) return;
        console.error('Failed to load Principal students filter options:', err);
        setError(
          err?.response?.data?.detail || 'Failed to load department, year, and semester options.'
        );
      } finally {
        if (mounted) setInitialLoading(false);
      }
    };
    initFilters();
    return () => {
      mounted = false;
    };
  }, [academicYear]);

  useEffect(() => {
    if (activeModule === 'external-inter-dept' && academicLevel === 'PG') {
      setActiveModule(null);
    }
    if (departments.length === 0) {
      setSelectedDeptId('');
      setYears([]);
      setSelectedYearKey('');
      setSelectedSemester('');
      return;
    }
    const currentDeptId = selectedDeptIdRef.current;
    const stillValid = departments.some((d) => String(d.id) === String(currentDeptId));
    const defaultDept = stillValid
      ? departments.find((d) => String(d.id) === String(currentDeptId))
      : departments.find((d) => !d.is_second_language_department && !d.class_teacher_disabled) ||
        departments[0];
    const nextDeptId = String(defaultDept.id);
    if (nextDeptId !== currentDeptId) {
      setSelectedDeptId(nextDeptId);
      setSelectedYearKey('');
      setSelectedSemester('');
    }
    loadDepartmentOptions(nextDeptId, academicLevel);
  }, [academicLevel, departments, activeModule, loadDepartmentOptions]);

  const handleDepartmentChange = (newDeptId) => {
    setSelectedDeptId(newDeptId);
    setSelectedYearKey('');
    setSelectedSemester('');
    loadDepartmentOptions(newDeptId, academicLevel);
  };

  const handleYearChange = (newYearKey) => {
    setSelectedYearKey(newYearKey);
    const nextYearObj = years.find((y) => String(y.key) === String(newYearKey)) || null;
    const semList = Array.isArray(nextYearObj?.semesters) ? nextYearObj.semesters : [];
    const matchedSem =
      semList.find((s) => String(s.semester_number) === String(selectedSemester)) ||
      semList.find((s) => s.is_current) ||
      semList[0] ||
      null;
    setSelectedSemester(matchedSem ? String(matchedSem.semester_number) : '');
  };

  const handleRefresh = () => {
    if (selectedDeptId) {
      loadDepartmentOptions(selectedDeptId, academicLevel, { force: true });
    }
    if (activeModule) {
      setRefreshTick((t) => t + 1);
    }
  };

  const selectedDepartmentObj = useMemo(() => {
    if (!selectedDeptId) return null;
    const found = departments.find((d) => String(d.id) === String(selectedDeptId));
    if (!found) return null;
    return {
      ...found,
      department_id: found.id,
      department_name: found.name,
      department_code: found.code,
      academic_level: academicLevel,
    };
  }, [departments, selectedDeptId, academicLevel]);

  const selectedYearObj = useMemo(() => {
    if (!selectedYearKey) return null;
    return years.find((y) => String(y.key) === String(selectedYearKey)) || null;
  }, [years, selectedYearKey]);

  const availableSemesters = useMemo(() => {
    return Array.isArray(selectedYearObj?.semesters) ? selectedYearObj.semesters : [];
  }, [selectedYearObj]);

  const selectedSemesterObj = useMemo(() => {
    if (!selectedSemester) return null;
    return (
      availableSemesters.find((s) => String(s.semester_number) === String(selectedSemester)) || null
    );
  }, [availableSemesters, selectedSemester]);

  const studentFilterContext = useMemo(() => {
    if (!selectedDepartmentObj?.id) return null;
    return {
      academic_level: academicLevel,
      academic_year: academicYear,
      department_id: selectedDepartmentObj.id,
      department_code: selectedDepartmentObj.code,
      department_name: selectedDepartmentObj.name,
      academic_year_id: selectedYearObj?.academic_year_id ?? '',
      academic_year_name: selectedYearObj?.academic_year_name ?? '',
      year_number: selectedYearObj?.year_number ?? '',
      year_label: selectedYearObj?.label ?? '',
      is_current_year: Boolean(selectedYearObj?.is_current),
      semester: selectedSemesterObj?.semester_number ?? '',
      semester_label: selectedSemesterObj?.label ?? '',
      is_current_semester: Boolean(selectedSemesterObj?.is_current),
    };
  }, [academicLevel, academicYear, selectedDepartmentObj, selectedYearObj, selectedSemesterObj]);

  const childModuleKey = `${activeModule || 'hub'}-${academicYear}-${academicLevel}-${selectedDeptId}-${refreshTick}`;

  const embeddedChildProps = {
    readOnly: true,
    isPrincipalReadOnly: true,
    isPrincipalView: true,
    embedded: true,
    filterContext: studentFilterContext,
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-3.5 pb-6 animate-fadeIn">
      {/* Persistent Top Navigation & Filter Bar */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                Students Management
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold uppercase tracking-wider bg-teal-50 text-[#085447] border border-teal-200/80">
                <Eye className="w-3 h-3" />
                <span>Principal View-Only</span>
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {selectedDepartmentObj
                ? `${selectedDepartmentObj.name} (${selectedDepartmentObj.code})`
                : `Select ${academicLevel} Department`}
              {selectedYearObj ? ` · ${selectedYearObj.label}` : ''}
              {selectedSemesterObj ? ` · ${selectedSemesterObj.label}` : ''}
              {academicLevel === 'PG'
                ? ' · 6 Periods/Day · PG-150 Marks Scheme'
                : ' · FYUGP · 5 Periods/Day'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/80">
              {[
                { id: 'UG', label: 'UG (FYUGP)' },
                { id: 'PG', label: 'PG (Postgraduate)' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAcademicLevel(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    academicLevel === tab.id
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeModule && (
              <button
                type="button"
                onClick={() => setActiveModule(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 text-[#085447] border border-teal-200 hover:bg-teal-100 text-xs font-bold transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>All Cards</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={initialLoading || loadingYears}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${initialLoading || loadingYears ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 1. Department -> 2. Year/Batch -> 3. Semester Dropdowns */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl px-3 py-2">
            <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              <Building2 className="w-3 h-3 text-[#085447]" />
              <span>{academicLevel} Department</span>
            </label>
            <select
              aria-label="Filter by Department"
              value={selectedDeptId}
              disabled={initialLoading || departments.length === 0}
              onChange={(e) => handleDepartmentChange(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
            >
              {departments.length === 0 ? (
                <option value="">No {academicLevel} departments available</option>
              ) : (
                departments.map((dept) => (
                  <option key={dept.id} value={String(dept.id)}>
                    {dept.name} ({dept.code})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl px-3 py-2">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <Calendar className="w-3 h-3 text-[#085447]" />
                <span>Year / Batch</span>
              </label>
              {selectedYearObj?.is_current && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase tracking-wider">
                  Current
                </span>
              )}
            </div>
            <select
              aria-label="Filter by Year"
              value={selectedYearKey}
              disabled={initialLoading || loadingYears || years.length === 0}
              onChange={(e) => handleYearChange(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
            >
              {years.length === 0 ? (
                <option value="">No enabled years</option>
              ) : (
                years.map((yr) => (
                  <option key={yr.key} value={String(yr.key)}>
                    {yr.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl px-3 py-2">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <Layers className="w-3 h-3 text-[#085447]" />
                <span>Semester</span>
              </label>
              {selectedSemesterObj?.is_current && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase tracking-wider">
                  Current
                </span>
              )}
            </div>
            <select
              aria-label="Filter by Semester"
              value={selectedSemester}
              disabled={initialLoading || loadingYears || availableSemesters.length === 0}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
            >
              {availableSemesters.length === 0 ? (
                <option value="">No semesters</option>
              ) : (
                availableSemesters.map((sem) => (
                  <option key={sem.semester_number} value={String(sem.semester_number)}>
                    {sem.label}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Direct Sub-View Navigation Pills */}
        {activeModule && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setActiveModule(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span>Modules</span>
            </button>
            {visibleModuleCards.map((card) => {
              const Icon = card.icon;
              const isActive = activeModule === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setActiveModule(card.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{card.title}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Content Area */}
      {initialLoading && !selectedDepartmentObj ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-10 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <p className="text-xs font-bold">Loading department filters...</p>
        </div>
      ) : !selectedDepartmentObj ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-xs font-bold text-slate-500">
          No {academicLevel} department available. Select another track or add a {academicLevel} department.
        </div>
      ) : (
        <PrincipalHodScopeProvider key={`${academicLevel}-${selectedDeptId}`} department={selectedDepartmentObj}>
          {!activeModule ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {visibleModuleCards.map((card) => {
                const Icon = card.icon;
                const copy =
                  academicLevel === 'PG' && card.pgDescription
                    ? card.pgDescription
                    : card.description;
                return (
                  <button
                    key={card.key}
                    type="button"
                    onClick={() => setActiveModule(card.key)}
                    className="group text-left bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between gap-3 cursor-pointer min-h-[135px]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-10 h-10 rounded-2xl bg-teal-50 text-[#085447] flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                        <Icon className="w-5 h-5 stroke-[1.8]" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {selectedSemesterObj && (
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10.5px] font-bold">
                            Sem {selectedSemesterObj.semester_number} · {academicLevel}
                          </span>
                        )}
                        <span className="w-6.5 h-6.5 rounded-full bg-slate-100 text-[#085447] group-hover:bg-[#085447] group-hover:text-white flex items-center justify-center transition-colors">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      <h3 className="text-sm font-black text-slate-900 group-hover:text-[#085447] transition">
                        {card.title}
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-relaxed">{copy}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : activeModule === 'progress-report' ? (
            isMbaPgContext({ contextData: selectedDepartmentObj }) ? (
              <MbaProgressReportExplorer
                key={`mba-pr-exp-${selectedDeptId}-${refreshTick}`}
                role="PRINCIPAL"
                initialBatch={selectedYearObj?.academic_year_name || ''}
              />
            ) : isMcaPgContext({ contextData: selectedDepartmentObj }) ? (
              <McaProgressReportExplorer
                key={`mca-pr-exp-${selectedDeptId}-${refreshTick}`}
                role="PRINCIPAL"
                initialBatch={selectedYearObj?.academic_year_name || ''}
              />
            ) : (
              <ProgressReportExplorer
                key={`pr-exp-${academicLevel}-${selectedDeptId}-${refreshTick}`}
                role="PRINCIPAL"
                externalDepartmentId={selectedDeptId}
                academicLevel={academicLevel}
              />
            )
          ) : activeModule === 'attendance' ? (
            <HodStudentAttendance key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'course-registration' ? (
            <HodStudentCourseRegistration key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'profile' ? (
            <HodStudentProfile key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'results' ? (
            <HodStudentResults key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'internals' ? (
            <HodStudentInternals key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'notes' ? (
            <HodStudentNotes key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'fine' ? (
            <TeacherFine key={childModuleKey} {...embeddedChildProps} />
          ) : activeModule === 'external-inter-dept' && academicLevel === 'UG' ? (
            <InterDepartmentStudentsExplorer
              key={`ext-inter-${selectedDeptId}-${selectedYearObj?.academic_year_name || ''}-${selectedSemester}-${refreshTick}`}
              role="PRINCIPAL"
              readOnly
              departmentId={selectedDeptId}
              departmentName={selectedDepartmentObj?.name || ''}
              batch={selectedYearObj?.academic_year_name || ''}
              semester={selectedSemester}
              filterContext={studentFilterContext}
              showBatchSemesterFilters={false}
              onBack={() => setActiveModule(null)}
            />
          ) : (
            <HodStudentDisciplinary key={childModuleKey} {...embeddedChildProps} />
          )}
        </PrincipalHodScopeProvider>
      )}
    </div>
  );
}