import React from 'react';
import {
  Users,
  GraduationCap,
  Calendar,
  FileBarChart2,
  CheckCheck,
  BookOpen,
  Repeat,
  CalendarOff,
  ArrowLeft,
  ArrowUpRight,
  UserCheck,
  Trash2,
} from 'lucide-react';

export default function DepartmentHubCards({
  department,
  onBackToDepartments,
  onSelectSection,
  onAssignHod,
  onDeleteHod,
  activeSection,
}) {
  if (!department) return null;

  const cards = [
    {
      key: 'FACULTY',
      title: 'Faculty',
      description: 'Department faculty members, teaching assignments, and roles.',
      badge:
        department.total_teachers !== undefined && department.total_teachers !== null
          ? `${department.total_teachers} Faculty`
          : 'Faculty',
      icon: Users,
    },
    {
      key: 'STUDENTS',
      title: 'Students',
      description: 'Enrolled students, batches, and academic records.',
      badge:
        department.total_students !== null && department.total_students !== undefined
          ? `${department.total_students} Students`
          : 'Students',
      icon: GraduationCap,
    },
    {
      key: 'TIMETABLE',
      title: 'Timetable',
      description: 'Department class schedules, periods, and weekly slots.',
      badge: 'Schedule',
      icon: Calendar,
    },
    {
      key: 'DEPARTMENT_REPORTS',
      title: 'Department Reports',
      description: 'Attendance summaries, academic analytics, and department reports.',
      badge: 'Reports',
      icon: FileBarChart2,
    },
    {
      key: 'PENDING_APPROVALS',
      title: 'Pending & Approvals',
      description: 'Review pending requests, enrollments, and approval queues.',
      badge: 'Approvals',
      icon: CheckCheck,
    },
    {
      key: 'SUBJECTS',
      title: 'Subjects',
      description: 'Courses, semesters, and assigned subject offerings.',
      badge: 'Courses',
      icon: BookOpen,
    },
    {
      key: 'SUBSTITUTIONS',
      title: 'Substitutions',
      description: 'Period substitution coverage and temporary class adjustments.',
      badge: 'Coverage',
      icon: Repeat,
    },
    {
      key: 'LEAVE_REQUEST',
      title: 'Leave Request',
      description: 'Faculty and student leave requests and status tracking.',
      badge: 'Leaves',
      icon: CalendarOff,
    },
  ];

  return (
    <div className="space-y-5 pb-12 animate-fadeIn">
      {/* Department Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackToDepartments}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Departments</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-black px-2.5 py-0.5 rounded-lg bg-[#085447]/10 text-[#085447]">
              {department.department_code || 'DEPT'}
            </span>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">
              {department.department_name}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {department.hod ? (
            <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex flex-wrap items-center gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#0d7363] block">
                  Assigned HOD
                </span>
                <span className="font-bold text-slate-900">
                  {department.hod.full_name || department.hod.username}
                </span>
                {(department.hod.email || department.hod.phone_number) && (
                  <span className="block text-[10.5px] text-slate-500">
                    {[department.hod.email, department.hod.phone_number].filter(Boolean).join(' · ')}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {onAssignHod && (
                  <button
                    type="button"
                    onClick={() => onAssignHod(department)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    Reassign HOD
                  </button>
                )}
                {onDeleteHod && (
                  <button
                    type="button"
                    onClick={() => onDeleteHod(department)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-[11px] font-bold text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete HOD</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="px-3.5 py-2 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs flex items-center gap-3">
              <span className="font-bold text-amber-800">HOD Not Assigned</span>
              {onAssignHod && (
                <button
                  type="button"
                  onClick={() => onAssignHod(department)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Assign HOD</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 8 Department Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {cards.map((item) => {
          const Icon = item.icon;
          const isSelected = activeSection === item.key;

          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectSection?.(item.key, department)}
              className={`group text-left rounded-2xl p-5 border transition flex flex-col justify-between gap-4 cursor-pointer ${
                isSelected
                  ? 'bg-teal-50/50 border-[#085447] ring-2 ring-[#085447]/20'
                  : 'bg-white border-slate-200/80 hover:border-teal-300 shadow-2xs'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {item.badge}
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-teal-50/80 text-[#085447] group-hover:bg-[#085447] group-hover:text-white flex items-center justify-center transition">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <h3 className="text-base font-black text-slate-900">{item.title}</h3>
                <p className="text-xs text-slate-500 leading-relaxed">{item.description}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}