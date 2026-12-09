import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
  { key: 'WORKLOAD', title: 'Workload', icon: BarChart2 },
  { key: 'CLASS_TEACHER', title: 'Class Teacher', icon: GraduationCap },
  { key: 'LEAVE', title: 'Leave Management', icon: Calendar },
  { key: 'SUBSTITUTIONS', title: 'Substitutions', icon: Repeat },
];

export default function PrincipalFacultyManagement() {
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [activeSection, setActiveSection] = useState(null);

  const [loadingFilters, setLoadingFilters] = useState(true);
  const [loadingCounts, setLoadingCounts] = useState(false);
  const [error, setError] = useState('');

  const [counts, setCounts] = useState({
    faculty: 0,
    workloadCourses: 0,
    classTeachers: 0,
    leaves: 0,
    substitutions: 0,
  });

  const loadDepartments = useCallback(async () => {
    try {
      setLoadingFilters(true);
      setError('');
      const data = await principalService.getFacultyFilterOptions();
      setDepartments(Array.isArray(data?.departments) ? data.departments : []);
    } catch (err) {
      console.error('Failed to load Principal faculty departments:', err);
      setError(err?.response?.data?.detail || 'Failed to load department list.');
    } finally {
      setLoadingFilters(false);
    }
  }, []);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  const selectedDepartmentObj = useMemo(() => {
    if (!selectedDeptId || selectedDeptId === 'ALL') return null;
    return departments.find((d) => String(d.id) === String(selectedDeptId)) || null;
  }, [departments, selectedDeptId]);

  const deptContextParams = useMemo(() => {
    return selectedDepartmentObj?.id ? { department_id: selectedDepartmentObj.id } : {};
  }, [selectedDepartmentObj]);

  const ctDisabled = Boolean(
    selectedDepartmentObj?.class_teacher_disabled ||
      selectedDepartmentObj?.is_second_language_department
  );

  const loadHubCounts = useCallback(async () => {
    if (loadingFilters) return;
    try {
      setLoadingCounts(true);
      const deptParam = selectedDepartmentObj?.id ? { department: selectedDepartmentObj.id } : {};
      const leaveDeptParam = selectedDepartmentObj?.id ? { department_id: selectedDepartmentObj.id } : {};
      const subScope = selectedDepartmentObj?.id ? 'HOD' : 'PRINCIPAL';

      const [facRes, ctRes, leaveRes, subRes] = await Promise.all([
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
      ]);

      const facArr = Array.isArray(facRes) ? facRes : facRes?.results || [];
      const ctArr = Array.isArray(ctRes) ? ctRes : ctRes?.results || [];
      const assignedCt = ctArr.filter((b) => Boolean(b.class_teacher_id || b.faculty_name)).length;
      const leavesArr = Array.isArray(leaveRes) ? leaveRes : [];
      const subItems = Array.isArray(subRes?.items) ? subRes.items : [];
      const totalCoursesCount = facArr.reduce(
        (acc, f) => acc + Number(f.assigned_subjects_count ?? (f.assigned_subjects?.length || 0)),
        0
      );

      setCounts({
        faculty: facArr.length,
        workloadCourses: totalCoursesCount,
        classTeachers: assignedCt,
        leaves: leavesArr.length,
        substitutions: subItems.length,
      });
    } catch (err) {
      console.error('Failed to load faculty management metrics:', err);
    } finally {
      setLoadingCounts(false);
    }
  }, [loadingFilters, selectedDepartmentObj, ctDisabled]);

  useEffect(() => {
    loadHubCounts();
  }, [loadHubCounts]);

  const cards = useMemo(
    () => [
      {
        key: 'PROFILES',
        title: 'Faculty Profile',
        description: 'View faculty directory, qualifications, specialization, and assigned papers.',
        badge: loadingCounts ? '...' : `${counts.faculty} Faculty`,
        icon: User,
      },
      {
        key: 'WORKLOAD',
        title: 'Workload',
        description: 'View weekly periods, monthly hours, and Core vs. Elective distribution.',
        badge: loadingCounts ? '...' : `${counts.workloadCourses} Assignments`,
        icon: BarChart2,
      },
      {
        key: 'CLASS_TEACHER',
        title: 'Class Teacher',
        description: ctDisabled
          ? 'Not applicable for Second Language departments.'
          : 'View batch Class Teacher assignments across active cohorts.',
        badge: ctDisabled ? 'N/A' : loadingCounts ? '...' : `${counts.classTeachers} Active`,
        icon: GraduationCap,
      },
      {
        key: 'LEAVE',
        title: 'Leave Management',
        description: 'Inspect department faculty leave records, balances, and substitution arrangements.',
        badge: loadingCounts ? '...' : `${counts.leaves} Leaves`,
        icon: Calendar,
      },
      {
        key: 'SUBSTITUTIONS',
        title: 'Substitutions',
        description: 'Inspect faculty period substitution history and coverage status.',
        badge: loadingCounts ? '...' : `${counts.substitutions} Subs`,
        icon: Repeat,
      },
    ],
    [counts, loadingCounts, ctDisabled]
  );

  const scopeDeptPayload = useMemo(
    () =>
      selectedDepartmentObj || {
        department_id: null,
        department_name: 'All Departments',
        department_code: 'ALL',
      },
    [selectedDepartmentObj]
  );

  return (
    <div className="max-w-[1600px] mx-auto space-y-3.5 pb-6 animate-fadeIn">
      {/* Compact Header & Department Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
            Faculty Management
          </h1>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10.5px] font-bold uppercase tracking-wider">
            <Eye className="w-3 h-3" />
            Principal View-Only
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Department:
            </span>
            <select
              aria-label="Department Filter"
              value={selectedDeptId}
              onChange={(e) => setSelectedDeptId(e.target.value)}
              disabled={loadingFilters}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer pr-1"
            >
              <option value="ALL">All Departments ({departments.length})</option>
              {departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>

          {activeSection && (
            <button
              type="button"
              onClick={() => setActiveSection(null)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-50 text-[#085447] border border-teal-200 hover:bg-teal-100 text-xs font-bold cursor-pointer transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Cards</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              loadDepartments();
              loadHubCounts();
            }}
            disabled={loadingFilters || loadingCounts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-2xs cursor-pointer transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${(loadingFilters || loadingCounts) ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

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
          <span>Loading departments...</span>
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
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                          {card.badge}
                        </span>
                        <span className="w-6.5 h-6.5 rounded-lg bg-teal-50 text-[#085447] group-hover:bg-[#085447] group-hover:text-white flex items-center justify-center transition">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <h3 className="text-sm font-black text-slate-900">{card.title}</h3>
                      <p className="text-xs text-slate-500 leading-snug">{card.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : activeSection === 'PROFILES' ? (
            <TeachersProfiles
              key={`pfm-prof-${selectedDeptId}`}
              isPrincipalView
              isPrincipalReadOnly
              readOnly
              canEdit={false}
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
              key={`pfm-work-${selectedDeptId}`}
              isPrincipalView
              isPrincipalReadOnly
              readOnly
              canEdit={false}
              filterContext={deptContextParams}
              onNavigateSection={(sec) => {
                if (sec === 'LEAVE_MANAGEMENT' || sec === 'LEAVE') setActiveSection('LEAVE');
                else if (sec === 'SUBSTITUTIONS') setActiveSection('SUBSTITUTIONS');
                else if (sec === 'PROFILES') setActiveSection('PROFILES');
              }}
            />
          ) : activeSection === 'CLASS_TEACHER' ? (
            <ClassTeacherAssignment
              key={`pfm-ct-${selectedDeptId}`}
              isPrincipalView
              isPrincipalReadOnly
              readOnly
              canEdit={false}
              filterContext={deptContextParams}
            />
          ) : activeSection === 'LEAVE' ? (
            <LeaveManagement
              key={`pfm-lv-${selectedDeptId}`}
              isPrincipalView
              isPrincipalReadOnly
              readOnly
              canEdit={false}
              filterContext={deptContextParams}
              onNavigateSection={(sec) => {
                if (sec === 'SUBSTITUTIONS') setActiveSection('SUBSTITUTIONS');
              }}
            />
          ) : (
            <SubstitutionsView
              key={`pfm-sub-${selectedDeptId}`}
              role={selectedDepartmentObj?.id ? 'HOD' : 'PRINCIPAL'}
              isPrincipalReadOnly
              readOnly
              canEdit={false}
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
    </div>
  );
}
