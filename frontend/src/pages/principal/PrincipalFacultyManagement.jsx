import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  User,
  BarChart2,
  GraduationCap,
  Calendar,
  Repeat,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Eye,
  RefreshCw,
  AlertCircle,
  Loader2,
  UserCheck,
  Mail,
  Phone,
  Trash2,
  Search,
  X,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import { hodService } from '../../api/hodService';
import { teacherService } from '../../api/teacherService';
import { subjectTeacherService } from '../../api/subjectTeacher';
import PrincipalHodScopeProvider from '../../components/principal/dept/PrincipalHodScopeProvider';
import TeachersProfiles from '../hod/faculty/TeachersProfiles';
import WorkloadManagement from '../hod/faculty/WorkloadManagement';
import ClassTeacherAssignment from '../hod/faculty/ClassTeacherAssignment';
import LeaveManagement from '../hod/LeaveManagement';
import SubstitutionsView from '../../components/substitutions/SubstitutionsView';

const SECTION_TABS = [
  { key: 'PROFILES', title: 'Faculty Profile', icon: User },
  { key: 'WORKLOAD', title: 'Workload & Hours', icon: BarChart2 },
  { key: 'CLASS_TEACHER', title: 'Class Teacher Assignments', icon: GraduationCap },
  { key: 'LEAVE', title: 'Leave Management', icon: Calendar },
  { key: 'SUBSTITUTIONS', title: 'Substitutions', icon: Repeat },
  { key: 'HODS', title: 'HODs Management', icon: UserCheck },
];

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

export default function PrincipalFacultyManagement({ academicYear = '2026-27' }) {
  const [academicLevel, setAcademicLevel] = useState('UG'); // 'UG' | 'PG'
  const [allDepartments, setAllDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [activeSection, setActiveSection] = useState(null);

  const [loadingFilters, setLoadingFilters] = useState(true);
  const [loadingCounts, setLoadingCounts] = useState(false);
  const [error, setError] = useState('');

  // In-memory per-(level+dept) cache for instant switching without full reload lag
  const metricsCacheRef = useRef(new Map());

  const [counts, setCounts] = useState({
    faculty: 0,
    workloadCourses: 0,
    classTeachers: 0,
    leaves: 0,
    substitutions: 0,
    hods: 0,
  });
  const [hodDirectory, setHodDirectory] = useState([]);
  const [deptHodsMap, setDeptHodsMap] = useState({});
  const [hodSearch, setHodSearch] = useState('');
  const [deleteHodTarget, setDeleteHodTarget] = useState(null);
  const [deletingHod, setDeletingHod] = useState(false);
  const [actionToast, setActionToast] = useState(null);

  const periodsPerDay = academicLevel === 'PG' ? 6 : 5;
  const levelLabel = academicLevel === 'PG' ? 'PG' : 'UG';

  const loadDepartments = useCallback(async () => {
    try {
      setLoadingFilters(true);
      setError('');
      const data = await principalService
        .getFacultyFilterOptions({ academic_year: academicYear })
        .catch(() => principalService.getFacultyFilterOptions());
      const list = Array.isArray(data?.departments) ? data.departments : [];
      setAllDepartments(list);
    } catch (err) {
      console.error('Failed to load Principal faculty departments:', err);
      setError(err?.response?.data?.detail || 'Failed to load department list.');
    } finally {
      setLoadingFilters(false);
    }
  }, [academicYear]);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  const departments = useMemo(
    () => allDepartments.filter((d) => inferDeptLevel(d) === academicLevel),
    [allDepartments, academicLevel]
  );

  // Reset department selection & active drilldown cleanly on UG/PG switch
  useEffect(() => {
    setSelectedDeptId('ALL');
    setActiveSection(null);
    setHodSearch('');
  }, [academicLevel]);

  const selectedDepartmentObj = useMemo(() => {
    if (!selectedDeptId || selectedDeptId === 'ALL') return null;
    return departments.find((d) => String(d.id) === String(selectedDeptId)) || null;
  }, [departments, selectedDeptId]);

  const deptLevelMap = useMemo(() => {
    const map = new Map();
    allDepartments.forEach((d) => {
      if (d?.id !== undefined && d?.id !== null) {
        map.set(String(d.id), inferDeptLevel(d));
      }
    });
    return map;
  }, [allDepartments]);

  const deptContextParams = useMemo(() => {
    return {
      academic_level: academicLevel,
      academic_year: academicYear,
      ...(selectedDepartmentObj?.id ? { department_id: selectedDepartmentObj.id } : {}),
    };
  }, [academicLevel, academicYear, selectedDepartmentObj]);

  const ctDisabled = Boolean(
    selectedDepartmentObj?.class_teacher_disabled ||
      selectedDepartmentObj?.is_second_language_department
  );

  const loadHubCounts = useCallback(
    async ({ forceRefresh = false } = {}) => {
      if (loadingFilters) return;
      const cacheKey = `${academicLevel}:${selectedDepartmentObj?.id || 'ALL'}`;
      const cached = metricsCacheRef.current.get(cacheKey);

      if (cached && !forceRefresh) {
        setCounts(cached.counts);
        setHodDirectory(cached.hodDirectory);
        setDeptHodsMap(cached.deptHodsMap);
        return;
      }

      try {
        setLoadingCounts(true);
        const deptParam = {
          academic_level: academicLevel,
          ...(selectedDepartmentObj?.id ? { department: selectedDepartmentObj.id } : {}),
        };
        const leaveDeptParam = {
          academic_level: academicLevel,
          ...(selectedDepartmentObj?.id ? { department_id: selectedDepartmentObj.id } : {}),
        };
        const subScope = selectedDepartmentObj?.id ? 'HOD' : 'PRINCIPAL';

        const [facRes, ctRes, leaveRes, subRes, hodRes] = await Promise.all([
          hodService.getFacultyProfiles(deptParam).catch(() => []),
          ctDisabled
            ? Promise.resolve([])
            : teacherService
                .getClassTeacherAssignments({
                  view: 'batches',
                  archived: 'false',
                  ...deptParam,
                })
                .catch(() => []),
          subjectTeacherService.getHodLeaveRequests(leaveDeptParam).catch(() => []),
          subjectTeacherService
            .getSubstitutions({
              scope: subScope,
              ...leaveDeptParam,
            })
            .catch(() => ({ items: [] })),
          principalService.getHODs({ academic_level: academicLevel }).catch(() => ({})),
        ]);

        const rawFacArr = Array.isArray(facRes) ? facRes : facRes?.results || [];
        const facArr = rawFacArr.filter((f) => {
          const fLevel =
            normalizeLevel(f?.academic_level || f?.level || f?.track) ||
            (f?.department_id ? deptLevelMap.get(String(f.department_id)) : null);
          return !fLevel || fLevel === academicLevel;
        });

        const ctArr = Array.isArray(ctRes) ? ctRes : ctRes?.results || [];
        const assignedCt = ctArr.filter((b) => Boolean(b.class_teacher_id || b.faculty_name)).length;
        const leavesArr = Array.isArray(leaveRes) ? leaveRes : [];
        const subItems = Array.isArray(subRes?.items) ? subRes.items : [];
        const totalCoursesCount = facArr.reduce(
          (acc, f) =>
            acc + Number(f.assigned_subjects_count ?? (f.assigned_subjects?.length || 0)),
          0
        );

        const hodDepts = Array.isArray(hodRes?.departments) ? hodRes.departments : [];
        const nextDeptHodsMap = {};
        hodDepts.forEach((hd) => {
          if (hd?.department_id !== undefined && hd?.department_id !== null) {
            const hdLevel = inferDeptLevel(hd);
            if (hdLevel === academicLevel) {
              nextDeptHodsMap[String(hd.department_id)] = hd.hod || null;
            }
          }
        });

        const rawDirList = Array.isArray(hodRes?.hod_directory)
          ? hodRes.hod_directory
          : hodDepts
              .filter((d) => d.hod && inferDeptLevel(d) === academicLevel)
              .map((d) => ({
                ...d.hod,
                academic_level: academicLevel,
                department_id: d.department_id,
                department_name: d.department_name,
                department_code: d.department_code,
              }));

        const dirList = rawDirList.filter((h) => {
          const hLevel =
            normalizeLevel(h?.academic_level || h?.level || h?.track) ||
            (h?.department_id ? deptLevelMap.get(String(h.department_id)) : null);
          return !hLevel || hLevel === academicLevel;
        });

        const scopedHodCount = selectedDepartmentObj?.id
          ? dirList.filter(
              (h) =>
                String(h.department_id) === String(selectedDepartmentObj.id) ||
                (Array.isArray(h.assigned_departments) &&
                  h.assigned_departments.some(
                    (ad) => String(ad.department_id) === String(selectedDepartmentObj.id)
                  ))
            ).length
          : dirList.length;

        const nextCounts = {
          faculty: facArr.length,
          workloadCourses: totalCoursesCount,
          classTeachers: assignedCt,
          leaves: leavesArr.length,
          substitutions: subItems.length,
          hods: scopedHodCount,
        };

        setDeptHodsMap(nextDeptHodsMap);
        setHodDirectory(dirList);
        setCounts(nextCounts);

        metricsCacheRef.current.set(cacheKey, {
          counts: nextCounts,
          hodDirectory: dirList,
          deptHodsMap: nextDeptHodsMap,
        });
      } catch (err) {
        console.error('Failed to load faculty management metrics:', err);
      } finally {
        setLoadingCounts(false);
      }
    },
    [loadingFilters, academicLevel, selectedDepartmentObj, ctDisabled, deptLevelMap]
  );

  useEffect(() => {
    loadHubCounts();
  }, [loadHubCounts]);

  const cards = useMemo(
    () => [
      {
        key: 'PROFILES',
        title: 'Faculty Profile',
        description: `View qualifications, specialization, active papers, and contact directory across ${departments.length} ${levelLabel} departments.`,
        badge: loadingCounts ? '...' : `${counts.faculty} ${levelLabel} Faculty`,
        icon: User,
      },
      {
        key: 'WORKLOAD',
        title: 'Workload & Hours',
        description: `Inspect weekly ${periodsPerDay}-period allocation, teaching hours, core vs elective papers, and workload distribution.`,
        badge: loadingCounts ? '...' : `${counts.workloadCourses} Weekly Papers`,
        icon: BarChart2,
      },
      {
        key: 'CLASS_TEACHER',
        title: 'Class Teacher Assignments',
        description: ctDisabled
          ? 'Not applicable for Second Language departments.'
          : `View and manage batch Class Teacher assignments across active ${levelLabel} cohorts.`,
        badge: ctDisabled ? 'N/A' : loadingCounts ? '...' : `${counts.classTeachers} Class Teachers`,
        icon: GraduationCap,
      },
      {
        key: 'LEAVE',
        title: 'Leave Management',
        description: 'Track faculty leave balances, records, approvals, and upcoming planned absences.',
        badge: loadingCounts ? '...' : `${counts.leaves} On Leave Today`,
        icon: Calendar,
      },
      {
        key: 'SUBSTITUTIONS',
        title: 'Substitutions',
        description: 'View, approve, and track period-wise faculty substitution duty arrangements.',
        badge: loadingCounts ? '...' : `${counts.substitutions} Active Coverages`,
        icon: Repeat,
      },
      {
        key: 'HODS',
        title: `${levelLabel} HODs Management`,
        description: `Monitor and assign approved ${levelLabel} Department heads, status, contact info, or remove HODs.`,
        badge: loadingCounts ? '...' : `${counts.hods} Active ${levelLabel} HODs`,
        icon: UserCheck,
      },
    ],
    [counts, loadingCounts, ctDisabled, departments.length, levelLabel, periodsPerDay]
  );

  const selectedDeptAssignedHod = useMemo(() => {
    if (!selectedDepartmentObj?.id) return null;
    return deptHodsMap[String(selectedDepartmentObj.id)] || null;
  }, [selectedDepartmentObj, deptHodsMap]);

  const filteredHodRows = useMemo(() => {
    const q = hodSearch.trim().toLowerCase();
    return hodDirectory.filter((h) => {
      if (selectedDeptId !== 'ALL') {
        const matchesPrimary = String(h.department_id || '') === String(selectedDeptId);
        const matchesAny =
          Array.isArray(h.assigned_departments) &&
          h.assigned_departments.some((ad) => String(ad.department_id) === String(selectedDeptId));
        if (!matchesPrimary && !matchesAny) return false;
      }
      if (!q) return true;
      return `${h.full_name || ''} ${h.email || ''} ${h.phone_number || ''} ${h.department_name || ''} ${h.department_code || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [hodDirectory, selectedDeptId, hodSearch]);

  const handleConfirmDeleteHod = async () => {
    if (!deleteHodTarget) return;
    try {
      setDeletingHod(true);
      const res = await principalService.deleteHOD(deleteHodTarget.id, deleteHodTarget.department_id);
      setDeleteHodTarget(null);
      setActionToast({
        type: 'success',
        text: res?.message || 'HOD removed cleanly.',
      });
      metricsCacheRef.current.clear();
      await loadHubCounts({ forceRefresh: true });
    } catch (err) {
      setActionToast({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to delete HOD.',
      });
    } finally {
      setDeletingHod(false);
    }
  };

  const scopeDeptPayload = useMemo(
    () =>
      selectedDepartmentObj
        ? { ...selectedDepartmentObj, academic_level: academicLevel }
        : {
            department_id: null,
            department_name: `All ${levelLabel} Departments`,
            department_code: levelLabel,
            academic_level: academicLevel,
          },
    [selectedDepartmentObj, academicLevel, levelLabel]
  );

  return (
    <div className="max-w-[1600px] mx-auto space-y-3.5 pb-6 animate-fadeIn">
      {/* Top Track Header (In-page UG / PG switch — no route reload) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#085447]">
            INSTITUTIONAL ADMINISTRATION
          </p>
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
            Faculty Management
          </h1>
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

          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700">
            Academic Year {academicYear}
          </span>

          <button
            type="button"
            onClick={() => {
              metricsCacheRef.current.clear();
              loadDepartments();
              loadHubCounts({ forceRefresh: true });
            }}
            disabled={loadingFilters || loadingCounts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-2xs cursor-pointer transition disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#085447] ${
                loadingFilters || loadingCounts ? 'animate-spin' : ''
              }`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-header + Department Filter Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-black text-slate-900">Faculty Management</h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-bold uppercase tracking-wider">
              <Eye className="w-3 h-3" />
              Principal View-Only
            </span>
          </div>

          {activeSection && (
            <button
              type="button"
              onClick={() => setActiveSection(null)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-50 text-[#085447] border border-teal-200 hover:bg-teal-100 text-xs font-bold cursor-pointer transition self-start sm:self-auto"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Cards</span>
            </button>
          )}
        </div>

        <p className="text-xs text-slate-500">
          {academicLevel === 'PG'
            ? `Postgraduate Faculty Management · ${periodsPerDay} Periods/Day · ${counts.faculty} Active PG Faculty across ${departments.length} PG departments`
            : `Undergraduate Faculty Management · ${periodsPerDay} Periods/Day · ${counts.faculty} Active UG Faculty across ${departments.length} UG departments`}
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Department:
            </span>
            <select
              aria-label="Department Filter"
              value={selectedDeptId}
              onChange={(e) => setSelectedDeptId(e.target.value)}
              disabled={loadingFilters}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer pr-1"
            >
              <option value="ALL">
                All {levelLabel} Departments ({departments.length})
              </option>
              {departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>

          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800">
            {loadingCounts ? '—' : counts.faculty} Active Faculty
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800">
            {loadingCounts ? '—' : counts.hods} {levelLabel} HODs
          </span>
        </div>
      </div>

      {selectedDepartmentObj && (
        <div className="bg-white rounded-2xl border border-teal-200/80 px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0d7363] block">
                Assigned {levelLabel} HOD · {selectedDepartmentObj.name} ({selectedDepartmentObj.code})
              </span>
              {selectedDeptAssignedHod ? (
                <p className="font-black text-slate-900">
                  {selectedDeptAssignedHod.full_name || selectedDeptAssignedHod.username}
                  {selectedDeptAssignedHod.email ? (
                    <span className="font-medium text-slate-500 ml-2">
                      · {selectedDeptAssignedHod.email}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p className="font-bold text-amber-700">HOD Not Assigned</p>
              )}
            </div>
          </div>

          {selectedDeptAssignedHod && (
            <button
              type="button"
              onClick={() =>
                setDeleteHodTarget({
                  id: selectedDeptAssignedHod.id,
                  full_name: selectedDeptAssignedHod.full_name || selectedDeptAssignedHod.username,
                  department_id: selectedDepartmentObj.id,
                  department_name: selectedDepartmentObj.name,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 font-bold text-xs transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete HOD</span>
            </button>
          )}
        </div>
      )}

      {actionToast && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            actionToast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{actionToast.text}</span>
          <button type="button" onClick={() => setActionToast(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Compact Section Switcher Bar (when a section is active) */}
      {activeSection && (
        <div className="flex flex-wrap items-center gap-1.5 bg-white rounded-2xl border border-slate-200/80 p-1.5 shadow-2xs">
          {SECTION_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveSection(tab.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  isActive
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Content Area Wrapped in PrincipalHodScopeProvider */}
      {loadingFilters ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading {levelLabel} departments...</span>
        </div>
      ) : (
        <PrincipalHodScopeProvider department={scopeDeptPayload}>
          {!activeSection ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {cards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.key}
                    type="button"
                    onClick={() => setActiveSection(card.key)}
                    className="group text-left bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-teal-300 shadow-2xs transition flex flex-col justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
                        <Icon className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                          {levelLabel} · {periodsPerDay} Periods
                        </span>
                        <span className="w-6.5 h-6.5 rounded-lg bg-teal-50 text-[#085447] group-hover:bg-[#085447] group-hover:text-white flex items-center justify-center transition">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200/70 text-[10.5px] font-bold">
                        {card.badge}
                      </span>
                      <h3 className="text-sm font-black text-slate-900">{card.title}</h3>
                      <p className="text-xs text-slate-500 leading-snug">{card.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : activeSection === 'PROFILES' ? (
            <TeachersProfiles
              key={`pfm-prof-${academicLevel}-${selectedDeptId}`}
              readOnly
              filterContext={deptContextParams}
              onNavigateSection={(sec) => {
                if (sec === 'LEAVE_MANAGEMENT' || sec === 'LEAVE') setActiveSection('LEAVE');
                else if (sec === 'SUBSTITUTIONS') setActiveSection('SUBSTITUTIONS');
                else if (sec === 'WORKLOAD') setActiveSection('WORKLOAD');
                else if (sec === 'CLASS_TEACHER') setActiveSection('CLASS_TEACHER');
              }}
            />
          ) : activeSection === 'WORKLOAD' ? (
            <WorkloadManagement
              key={`pfm-work-${academicLevel}-${selectedDeptId}`}
              readOnly
              filterContext={deptContextParams}
              onNavigateSection={(sec) => {
                if (sec === 'LEAVE_MANAGEMENT' || sec === 'LEAVE') setActiveSection('LEAVE');
                else if (sec === 'SUBSTITUTIONS') setActiveSection('SUBSTITUTIONS');
                else if (sec === 'PROFILES') setActiveSection('PROFILES');
              }}
            />
          ) : activeSection === 'CLASS_TEACHER' ? (
            <ClassTeacherAssignment
              key={`pfm-ct-${academicLevel}-${selectedDeptId}`}
              readOnly
              filterContext={deptContextParams}
            />
          ) : activeSection === 'LEAVE' ? (
            <LeaveManagement
              key={`pfm-lv-${academicLevel}-${selectedDeptId}`}
              readOnly
              filterContext={deptContextParams}
              onNavigateSection={(sec) => {
                if (sec === 'SUBSTITUTIONS') setActiveSection('SUBSTITUTIONS');
              }}
            />
          ) : activeSection === 'HODS' ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {levelLabel} HODs Management ({filteredHodRows.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Approved {levelLabel} Heads of Department, their assigned departments, status, and contact details.
                  </p>
                </div>

                <div className="relative min-w-[230px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={hodSearch}
                    onChange={(e) => setHodSearch(e.target.value)}
                    placeholder={`Search ${levelLabel} HOD name, email, dept...`}
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-[#085447]"
                  />
                </div>
              </div>

              {filteredHodRows.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs space-y-1.5 border border-dashed border-slate-200 rounded-xl">
                  <UserCheck className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="font-bold text-slate-700">No Approved {levelLabel} HODs Found</p>
                  <p className="text-[11px] text-slate-500">
                    Approve HOD applications in Pending Approvals and assign them inside {levelLabel} Departments.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[760px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="py-2.5 px-3">HOD Name</th>
                        <th className="py-2.5 px-3">Assigned Department</th>
                        <th className="py-2.5 px-3">Contact &amp; Profile</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredHodRows.map((h) => (
                        <tr key={h.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-[#085447] text-white font-bold flex items-center justify-center text-xs shrink-0">
                                {(h.full_name || h.username || 'HD').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="font-bold text-slate-900">{h.full_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  {h.designation || 'Head of Department'}
                                  {h.qualification ? ` · ${h.qualification}` : ''}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            {h.department_name ? (
                              <div>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-teal-50 text-[#085447] border border-teal-200 font-bold text-[11px]">
                                  {h.department_code ? `${h.department_code} · ` : ''}
                                  {h.department_name}
                                </span>
                                {h.assigned_date && (
                                  <div className="text-[10.5px] text-slate-400 mt-0.5">
                                    Assigned: {h.assigned_date}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[11px]">
                                Department Unassigned
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 space-y-0.5 text-[11px] text-slate-600">
                            <div className="flex items-center gap-1.5">
                              <Mail className="w-3 h-3 text-slate-400" />
                              <span>{h.email || '—'}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <span>{h.phone_number || '—'}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {h.account_status || 'ACTIVE'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => setDeleteHodTarget(h)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 hover:text-rose-700 text-xs font-bold transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete HOD</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <SubstitutionsView
              key={`pfm-sub-${academicLevel}-${selectedDeptId}`}
              role={selectedDepartmentObj?.id ? 'HOD' : 'PRINCIPAL'}
              readOnly
              filterContext={deptContextParams}
              config={{
                showHodActions: false,
                showDepartmentFilter: false,
                showYearSemesterFilter: true,
                showFacultyFilter: true,
              }}
            />
          )}
        </PrincipalHodScopeProvider>
      )}

      {deleteHodTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-700">
                <Trash2 className="w-4 h-4" />
                <h3 className="text-base font-black text-slate-900">Delete HOD</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteHodTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Are you sure you want to delete HOD{' '}
              <strong className="text-slate-900">{deleteHodTarget.full_name}</strong>
              {deleteHodTarget.department_name
                ? ` (${deleteHodTarget.department_name})`
                : ''}
              ? They will be cleanly unassigned from their department without affecting courses, faculty, or student records.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteHodTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingHod}
                onClick={handleConfirmDeleteHod}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deletingHod && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete HOD</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}