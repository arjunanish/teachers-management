import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  Briefcase,
  UserCheck,
  BookMarked,
  ArrowLeft,
  ArrowUpRight,
  Loader2,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { teacherService } from '../../../api/teacherService';
import { logbookService } from '../../../api/logbookService';
import { useHodStream } from '../../../context/HodStreamContext';
import TeachersProfiles from '../../../pages/hod/faculty/TeachersProfiles';
import WorkloadManagement from '../../../pages/hod/faculty/WorkloadManagement';
import ClassTeacherAssignment from '../../../pages/hod/faculty/ClassTeacherAssignment';
import DigitalLogBookView from '../../logbook/DigitalLogBookView';

export default function DeptFacultySection({
  department,
  onBackToHub,
}) {
  const [activeSubCard, setActiveSubCard] = useState(null); // PROFILES | WORKLOAD | CLASS_TEACHER | LOG_BOOK
  const [counts, setCounts] = useState({
    faculty: 0,
    assignments: 0,
    classTeachers: 0,
    logs: 0,
  });
  const [loadingCounts, setLoadingCounts] = useState(true);

  const { isSecondLanguageDept, classTeacherDisabled } = useHodStream();
  const ctDisabled = Boolean(
    classTeacherDisabled ||
      isSecondLanguageDept ||
      department?.class_teacher_disabled ||
      department?.is_second_language_department
  );
  const deptId = department?.department_id;

  const loadFacultyHubCounts = useCallback(async () => {
    if (!deptId) return;
    try {
      setLoadingCounts(true);
      const [facRes, assignRes, ctRes, logRes] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getFacultyAssignments().catch(() => []),
        ctDisabled
          ? Promise.resolve([])
          : teacherService
              .getClassTeacherAssignments({ view: 'batches', archived: 'false' })
              .catch(() => []),
        logbookService.getLogBookEntries({ scope: 'HOD' }).catch(() => ({ results: [] })),
      ]);

      const facArr = Array.isArray(facRes) ? facRes : facRes?.results || [];
      const assignArr = Array.isArray(assignRes) ? assignRes : assignRes?.results || [];
      const ctArr = Array.isArray(ctRes) ? ctRes : ctRes?.results || [];
      const assignedCtCount = ctArr.filter((b) => Boolean(b.class_teacher_id || b.class_teacher)).length;
      const logsArr = Array.isArray(logRes?.results)
        ? logRes.results
        : Array.isArray(logRes)
        ? logRes
        : [];

      setCounts({
        faculty: facArr.length,
        assignments: assignArr.length,
        classTeachers: assignedCtCount,
        logs: logsArr.length,
      });
    } catch (err) {
      console.error('Failed to load department faculty hub metrics:', err);
    } finally {
      setLoadingCounts(false);
    }
  }, [deptId, ctDisabled]);

  useEffect(() => {
    loadFacultyHubCounts();
  }, [loadFacultyHubCounts]);

  const subCards = [
    {
      key: 'PROFILES',
      title: 'Teachers Profile',
      description: `Inspect ${department?.department_code || 'department'} faculty directory, qualifications, and profiles.`,
      badge: loadingCounts ? '...' : `${counts.faculty} Faculty`,
      icon: Users,
      disabled: false,
    },
    {
      key: 'WORKLOAD',
      title: 'Teachers Workload',
      description: 'Inspect weekly hours, subject assignments, and monthly workload distribution.',
      badge: loadingCounts ? '...' : `${counts.assignments} Courses`,
      icon: Briefcase,
      disabled: false,
    },
    {
      key: 'CLASS_TEACHER',
      title: 'Class Teacher',
      description: ctDisabled
        ? 'Disabled for Second Language departments.'
        : 'View and manage batch class teacher assignments.',
      badge: ctDisabled ? 'Disabled' : loadingCounts ? '...' : `${counts.classTeachers} Assigned`,
      icon: UserCheck,
      disabled: ctDisabled,
    },
    {
      key: 'LOG_BOOK',
      title: 'Log Book',
      description: 'Subject-wise log book entries showing topics taught and faculty per subject.',
      badge: loadingCounts ? '...' : `${counts.logs} Logs`,
      icon: BookMarked,
      disabled: false,
    },
  ];

  const handleNavigateSubSection = (nextKey) => {
    if (!nextKey || (nextKey === 'CLASS_TEACHER' && ctDisabled)) return;
    setActiveSubCard(nextKey);
  };

  return (
    <div className="space-y-5 pb-12 animate-fadeIn">
      {/* Top Department Breadcrumb & Sub-Section Switcher */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              if (activeSubCard) {
                setActiveSubCard(null);
              } else {
                onBackToHub?.();
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>
              {activeSubCard
                ? `Back to ${department?.department_code || 'Department'} Faculty Cards`
                : `Back to ${department?.department_code || 'Department'} Hub`}
            </span>
          </button>
          <h2 className="text-lg font-black text-slate-900">
            {department?.department_name} · Faculty
          </h2>
        </div>

        {activeSubCard && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            {subCards
              .filter((c) => !c.disabled)
              .map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => handleNavigateSubSection(c.key)}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                    activeSubCard === c.key
                      ? 'bg-[#085447] text-white border-[#085447]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-teal-50'
                  }`}
                >
                  {c.title}
                </button>
              ))}
          </div>
        )}
      </div>

      {/* 4 Faculty Sub-Cards */}
      {!activeSubCard && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {subCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.key}
                type="button"
                disabled={card.disabled}
                onClick={() => !card.disabled && setActiveSubCard(card.key)}
                className={`group text-left rounded-2xl p-5 border transition flex flex-col justify-between gap-4 ${
                  card.disabled
                    ? 'bg-slate-50 border-slate-200/70 opacity-70 cursor-not-allowed'
                    : 'bg-white border-slate-200/80 hover:border-teal-300 shadow-2xs cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                      {card.badge}
                    </span>
                    <span className="w-7 h-7 rounded-lg bg-teal-50 text-[#085447] group-hover:bg-[#085447] group-hover:text-white flex items-center justify-center transition">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-black text-slate-900">{card.title}</h3>
                  <p className="text-xs text-slate-500">{card.description}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Reused HOD Views Scoped Strictly to Clicked Department ID */}
      {activeSubCard === 'PROFILES' && (
        <TeachersProfiles
          key={`prof-${deptId}`}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onNavigateSection={handleNavigateSubSection}
        />
      )}

      {activeSubCard === 'WORKLOAD' && (
        <WorkloadManagement
          key={`work-${deptId}`}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onNavigateSection={handleNavigateSubSection}
        />
      )}

      {activeSubCard === 'CLASS_TEACHER' && !ctDisabled && (
        <ClassTeacherAssignment
          key={`ct-${deptId}`}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onNavigateSection={handleNavigateSubSection}
        />
      )}

      {activeSubCard === 'LOG_BOOK' && (
        <DigitalLogBookView
          key={`log-${deptId}`}
          role="HOD"
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
        />
      )}
    </div>
  );
}
