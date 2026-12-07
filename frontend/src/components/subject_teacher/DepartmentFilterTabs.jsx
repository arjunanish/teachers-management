import React, { useMemo } from 'react';
import { Building2 } from 'lucide-react';

/**
 * Resolves a stable department key and concise display label for a roster student entry.
 */
export function getStudentDepartmentInfo(student) {
  const deptId = student?.department_id ?? null;
  const rawName = String(student?.department_name || '').trim();
  const rawCode = String(student?.department_code || '').trim();
  const classFallback = String(student?.academic_class_name || '').trim();

  const label =
    rawName ||
    rawCode ||
    (classFallback ? classFallback.split(' - ')[0].trim() : 'General');

  const key = deptId
    ? `dept-${deptId}`
    : rawCode
    ? `code-${rawCode.toUpperCase()}`
    : `lbl-${label.toUpperCase()}`;

  return { key, label, code: rawCode || label, id: deptId };
}

/**
 * Extracts distinct enrolled departments with counts, sorted alphabetically.
 */
export function extractRosterDepartments(roster = []) {
  const counts = new Map();
  for (const st of roster) {
    const info = getStudentDepartmentInfo(st);
    const existing = counts.get(info.key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(info.key, { ...info, count: 1 });
    }
  }
  return Array.from(counts.values()).sort((a, b) => a.label.localeCompare(b.label));
}

function compareRollNumbers(a, b) {
  const rollA = String(a?.roll_number || a?.register_number || a?.student_id || '').trim();
  const rollB = String(b?.roll_number || b?.register_number || b?.student_id || '').trim();
  const rollCmp = rollA.localeCompare(rollB, undefined, { numeric: true, sensitivity: 'base' });
  if (rollCmp !== 0) return rollCmp;
  return String(a?.name || a?.student_name || '').localeCompare(String(b?.name || b?.student_name || ''));
}

/**
 * Filters a roster by selected department key ('ALL' keeps everyone) and sorts
 * cleanly by department and roll/register number.
 */
export function filterAndSortRosterByDepartment(roster = [], selectedDepartment = 'ALL') {
  if (!Array.isArray(roster) || roster.length === 0) return [];
  const filtered =
    !selectedDepartment || selectedDepartment === 'ALL'
      ? [...roster]
      : roster.filter((st) => getStudentDepartmentInfo(st).key === selectedDepartment);

  return filtered.sort((a, b) => {
    if (!selectedDepartment || selectedDepartment === 'ALL') {
      const deptA = getStudentDepartmentInfo(a).label;
      const deptB = getStudentDepartmentInfo(b).label;
      const deptCmp = deptA.localeCompare(deptB);
      if (deptCmp !== 0) return deptCmp;
    }
    return compareRollNumbers(a, b);
  });
}

/**
 * Inline badge displaying a student's home department when multiple departments share a subject.
 */
export function StudentDepartmentBadge({ student, visible = true }) {
  if (!visible || !student) return null;
  const info = getStudentDepartmentInfo(student);
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-50 text-[#085447] border border-teal-200 text-[9.5px] font-bold">
      {info.label}
    </span>
  );
}

/**
 * Responsive green/teal department filter tab strip rendered automatically
 * whenever enrolled students belong to two or more distinct departments.
 */
export default function DepartmentFilterTabs({
  roster = [],
  selectedDepartment = 'ALL',
  onSelectDepartment,
  className = '',
}) {
  const departments = useMemo(() => extractRosterDepartments(roster), [roster]);

  if (departments.length <= 1) {
    return null;
  }

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 px-3.5 py-2.5 bg-teal-50/45 border border-teal-200/75 rounded-xl ${className}`}
      role="tablist"
      aria-label="Filter students by department"
    >
      <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[#085447] uppercase tracking-wider mr-1">
        <Building2 className="w-3.5 h-3.5" />
        <span>Department:</span>
      </span>

      <button
        type="button"
        role="tab"
        aria-selected={selectedDepartment === 'ALL'}
        onClick={() => onSelectDepartment('ALL')}
        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
          selectedDepartment === 'ALL'
            ? 'bg-[#085447] text-white border-[#085447] shadow-xs'
            : 'bg-white text-slate-700 border-slate-200 hover:border-[#085447]/40 hover:text-[#085447]'
        }`}
      >
        All Departments ({roster.length})
      </button>

      {departments.map((dept) => {
        const isActive = selectedDepartment === dept.key;
        return (
          <button
            key={dept.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelectDepartment(dept.key)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
              isActive
                ? 'bg-[#085447] text-white border-[#085447] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-[#085447]/40 hover:text-[#085447]'
            }`}
          >
            {dept.label} ({dept.count})
          </button>
        );
      })}
    </div>
  );
}
