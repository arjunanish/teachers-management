import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Building2,
  Layers,
  Users,
  Search,
  ChevronRight,
  ChevronLeft,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Eye,
  GraduationCap,
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import StudentProgressReportBoxes from './StudentProgressReportBoxes';

const PAGE_SIZE = 10;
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

export default function ProgressReportExplorer({
  role = 'PRINCIPAL',
  academicLevel: externalAcademicLevel = null,
  onAcademicLevelChange = null,
  showLevelSwitcher = false,
  externalDepartmentId = null,
  onDepartmentChange = null,
  showDepartmentSelector = false,
  startAtStudents = false,
  onBack = null,
  backLabel = 'Back',
}) {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const [internalLevel, setInternalLevel] = useState(
    normalizeLevel(externalAcademicLevel) || 'UG'
  );
  const academicLevel = normalizeLevel(externalAcademicLevel) || internalLevel;

  const [loading, setLoading] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [error, setError] = useState('');

  const [allDepartments, setAllDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState(
    externalDepartmentId ? String(externalDepartmentId) : ''
  );
  const [batches, setBatches] = useState([]);
  const [availableYears, setAvailableYears] = useState([]);
  const [availableSemesters, setAvailableSemesters] = useState([]);
  const [filterYear, setFilterYear] = useState('');
  const [filterSemester, setFilterSemester] = useState('');
  const [sortBy, setSortBy] = useState('roll');
  const [selectedBatch, setSelectedBatch] = useState(null);
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const departments = useMemo(
    () => allDepartments.filter((d) => inferDeptLevel(d) === academicLevel),
    [allDepartments, academicLevel]
  );

  useEffect(() => {
    if (externalDepartmentId && String(externalDepartmentId) !== String(selectedDeptId)) {
      setSelectedDeptId(String(externalDepartmentId));
      setSelectedBatch(null);
      setSelectedStudent(null);
      setCurrentPage(1);
    }
  }, [externalDepartmentId, selectedDeptId]);

  const fetchCohorts = useCallback(
    async ({
      level = academicLevel,
      deptId = null,
      classId = null,
      year = filterYear,
      sem = filterSemester,
      sort = sortBy,
    } = {}) => {
      if (authLoading) return;
      if (!isAuthenticated || !user) {
        setLoading(false);
        setLoadingStudents(false);
        setError('Your session has expired. Please sign in again.');
        return;
      }

      try {
        if (classId) {
          setLoadingStudents(true);
        } else {
          setLoading(true);
        }
        setError('');

        const params = { academic_level: level };
        if (deptId) params.department_id = deptId;
        if (classId) params.academic_class_id = classId;
        if (year) params.academic_year = year;
        if (sem) params.semester = sem;
        if (sort) params.sort_by = sort;

        const res = await apiClient.get('/students/progress-report/cohorts/', { params });
        const payload = res.data || {};

        if (Array.isArray(payload.departments) && payload.departments.length > 0) {
          setAllDepartments(payload.departments);
          const scopedDepts = payload.departments.filter(
            (d) => inferDeptLevel(d) === level
          );
          const hasCurrent = scopedDepts.some(
            (d) => String(d.id) === String(deptId || selectedDeptId)
          );
          if (!hasCurrent && scopedDepts.length > 0 && !externalDepartmentId) {
            const fallbackDeptId = String(scopedDepts[0].id);
            setSelectedDeptId(fallbackDeptId);
            if (!deptId && !classId) {
              const retryRes = await apiClient.get('/students/progress-report/cohorts/', {
                params: { ...params, department_id: fallbackDeptId },
              });
              Object.assign(payload, retryRes.data || {});
            }
          }
        }

        if (Array.isArray(payload.available_academic_years)) {
          setAvailableYears(payload.available_academic_years);
        }
        if (Array.isArray(payload.available_semesters)) {
          setAvailableSemesters(payload.available_semesters);
        }

        const batchList = Array.isArray(payload.batches)
          ? payload.batches.filter(
              (b) => (normalizeLevel(b.academic_level || b.level) || level) === level
            )
          : [];
        setBatches(batchList);

        const stuList = Array.isArray(payload.students) ? payload.students : [];
        setStudents(stuList);
        setCurrentPage(1);

        if (classId) {
          const found = batchList.find(
            (b) => String(b.academic_class_id) === String(classId)
          );
          if (found) setSelectedBatch(found);
        } else if (startAtStudents && batchList.length > 0) {
          const defaultBatch =
            batchList.find(
              (b) => String(b.academic_class_id) === String(payload.selected_class_id)
            ) || batchList[0];
          setSelectedBatch(defaultBatch || null);
        } else if (!classId) {
          setSelectedBatch(null);
        }
      } catch (err) {
        setError(
          err?.response?.data?.detail || 'Failed to load batches and students for progress reports.'
        );
      } finally {
        setLoading(false);
        setLoadingStudents(false);
      }
    },
    [
      authLoading,
      isAuthenticated,
      user,
      academicLevel,
      selectedDeptId,
      externalDepartmentId,
      startAtStudents,
      filterYear,
      filterSemester,
      sortBy,
    ]
  );

  useEffect(() => {
    if (authLoading) return;
    setSelectedStudent(null);
    setSelectedBatch(null);
    setFilterYear('');
    setFilterSemester('');
    fetchCohorts({
      level: academicLevel,
      deptId: externalDepartmentId || null,
      year: '',
      sem: '',
    });
  }, [authLoading, isAuthenticated, academicLevel, externalDepartmentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSwitchLevel = (nextLevel) => {
    if (nextLevel === academicLevel) return;
    setInternalLevel(nextLevel);
    if (typeof onAcademicLevelChange === 'function') {
      onAcademicLevelChange(nextLevel);
    }
    setSelectedDeptId('');
    setSelectedBatch(null);
    setSelectedStudent(null);
    setFilterYear('');
    setFilterSemester('');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const handleSelectDept = (nextDeptId) => {
    setSelectedDeptId(nextDeptId);
    setSelectedBatch(null);
    setSelectedStudent(null);
    setFilterYear('');
    setFilterSemester('');
    setSearchQuery('');
    setCurrentPage(1);
    if (typeof onDepartmentChange === 'function') {
      onDepartmentChange(nextDeptId);
    }
    fetchCohorts({ level: academicLevel, deptId: nextDeptId, year: '', sem: '' });
  };

  const handleSelectBatch = (batch) => {
    setSelectedBatch(batch);
    setSelectedStudent(null);
    setSearchQuery('');
    setCurrentPage(1);
    fetchCohorts({
      level: academicLevel,
      deptId: selectedDeptId || externalDepartmentId || null,
      classId: batch.academic_class_id,
    });
  };

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? students
      : students.filter(
          (s) =>
            (s.full_name || '').toLowerCase().includes(q) ||
            (s.roll_number || '').toLowerCase().includes(q) ||
            (s.admission_number || '').toLowerCase().includes(q) ||
            (s.register_number || '').toLowerCase().includes(q)
        );
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name') {
        return (a.full_name || '').localeCompare(b.full_name || '');
      }
      if (sortBy === 'admission') {
        return (a.admission_number || '').localeCompare(b.admission_number || '');
      }
      if (sortBy === 'attendance_desc') {
        return (b.attendance_percentage ?? -1) - (a.attendance_percentage ?? -1);
      }
      if (sortBy === 'attendance_asc') {
        return (a.attendance_percentage ?? 999) - (b.attendance_percentage ?? 999);
      }
      return String(a.roll_number || '').localeCompare(String(b.roll_number || ''), undefined, {
        numeric: true,
      });
    });
    return sorted;
  }, [students, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedStudents = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return filteredStudents.slice(startIdx, startIdx + PAGE_SIZE);
  }, [filteredStudents, safePage]);

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages = new Set([1, totalPages, safePage, safePage - 1, safePage + 1]);
    return [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  }, [totalPages, safePage]);

  if (selectedStudent) {
    return (
      <StudentProgressReportBoxes
        studentId={selectedStudent.student_id}
        academicLevel={academicLevel}
        readOnly
        onBack={() => setSelectedStudent(null)}
        backLabel={
          selectedBatch
            ? `Back to ${selectedBatch.batch_label} Students`
            : 'Back to Students List'
        }
      />
    );
  }

  return (
    <div className="space-y-4 text-slate-800 animate-fadeIn">
      {/* Header & Top Department / UG-PG Filter */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{backLabel}</span>
              </button>
            )}
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-black text-slate-900 tracking-tight">
                  Student Progress Reports
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                  <Eye className="w-3 h-3 text-[#085447]" />
                  View Only
                </span>

                {showLevelSwitcher && (
                  <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 ml-1">
                    {[
                      { id: 'UG', label: 'UG (FYUGP)' },
                      { id: 'PG', label: 'PG (Postgraduate)' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => handleSwitchLevel(tab.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          academicLevel === tab.id
                            ? 'bg-[#085447] text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <p className="text-xs text-slate-500 font-medium">
                {selectedBatch
                  ? `${selectedBatch.batch_label} · Click a student to open their semester progress report`
                  : role === 'CLASS_TEACHER'
                  ? 'Select a student from your class list to inspect reached semester internal marks'
                  : academicLevel === 'PG'
                  ? 'Select a PG batch cohort to view students and open individual progress reports (PG-150 Marks · 80 Internal + 100 Written · 6 Periods/Day)'
                  : 'Select a UG batch cohort to view students and open individual square-box progress reports (FYUGP · 5 Periods/Day)'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {showDepartmentSelector && departments.length > 0 && (
              <div className="min-w-[210px]">
                <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  <Building2 className="w-3 h-3 text-[#085447]" />
                  <span>{academicLevel} Department</span>
                </label>
                <select
                  aria-label="Select Department for Progress Reports"
                  value={selectedDeptId}
                  onChange={(e) => handleSelectDept(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {availableYears.length > 0 && (
              <div className="min-w-[140px]">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Batch / Year
                </label>
                <select
                  aria-label="Filter by Batch Year"
                  value={filterYear}
                  onChange={(e) => {
                    const yr = e.target.value;
                    setFilterYear(yr);
                    setSelectedBatch(null);
                    setCurrentPage(1);
                    fetchCohorts({
                      level: academicLevel,
                      deptId: selectedDeptId || externalDepartmentId || null,
                      year: yr,
                      sem: filterSemester,
                    });
                  }}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                >
                  <option value="">All Batches</option>
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {availableSemesters.length > 0 && !startAtStudents && (
              <div className="min-w-[130px]">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Semester
                </label>
                <select
                  aria-label="Filter by Semester"
                  value={filterSemester}
                  onChange={(e) => {
                    const sm = e.target.value;
                    setFilterSemester(sm);
                    setSelectedBatch(null);
                    setCurrentPage(1);
                    fetchCohorts({
                      level: academicLevel,
                      deptId: selectedDeptId || externalDepartmentId || null,
                      year: filterYear,
                      sem: sm,
                    });
                  }}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                >
                  <option value="">All Semesters</option>
                  {availableSemesters.map((sm) => (
                    <option key={sm} value={String(sm)}>
                      Semester {sm}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {selectedBatch && !startAtStudents && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setSelectedBatch(null);
                setSearchQuery('');
                setCurrentPage(1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Batches ({batches.length})</span>
            </button>

            <span className="text-xs font-bold text-[#085447]">
              Active Cohort: {selectedBatch.batch_label} (Sem {selectedBatch.active_semester} ·{' '}
              {academicLevel})
            </span>
          </div>
        )}

        {startAtStudents && batches.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Class Cohort:
            </span>
            {batches.map((b) => {
              const active =
                String(selectedBatch?.academic_class_id) === String(b.academic_class_id);
              return (
                <button
                  key={b.academic_class_id}
                  type="button"
                  onClick={() => handleSelectBatch(b)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'bg-[#085447] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {b.batch_label} (Sem {b.active_semester})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              fetchCohorts({
                level: academicLevel,
                deptId: selectedDeptId || externalDepartmentId || null,
                classId: selectedBatch?.academic_class_id || null,
              })
            }
            className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 text-[11px] font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="min-h-[260px] bg-white rounded-2xl border border-slate-200/80 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <p className="text-xs font-bold">Loading {academicLevel} batches and student rosters...</p>
        </div>
      ) : !selectedBatch && !startAtStudents ? (
        batches.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-1.5">
            <Layers className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">
              No active {academicLevel} batches found
            </p>
            <p className="text-xs text-slate-400">
              No Admin-enabled active {academicLevel} cohorts exist for this department yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {batches.map((batch) => (
              <button
                key={batch.academic_class_id}
                type="button"
                onClick={() => handleSelectBatch(batch)}
                className="group text-left bg-white rounded-2xl border border-slate-200/80 hover:border-[#085447] p-4 shadow-2xs hover:shadow-md transition flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center shrink-0">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Sem {batch.active_semester}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200">
                      {academicLevel}
                    </span>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-black text-slate-900 group-hover:text-[#085447] transition">
                    {batch.batch_label}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {batch.course_name} · Class Teacher: {batch.class_teacher_name}
                  </p>
                </div>

                <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
                  <span className="inline-flex items-center gap-1.5 text-slate-700">
                    <Users className="w-3.5 h-3.5 text-[#085447]" />
                    {batch.students_count} Students
                    {batch.attendance_percentage !== undefined &&
                    batch.attendance_percentage !== null
                      ? ` · Avg Att: ${batch.attendance_percentage}%`
                      : ''}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#085447]">
                    View Students <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        )
      ) : loadingStudents ? (
        <div className="min-h-[240px] bg-white rounded-2xl border border-slate-200/80 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <p className="text-xs font-bold">Loading students list...</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className="px-4 py-3.5 bg-[#F8FAF9] border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[210px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search by student name, roll or admission no..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] focus:ring-2 focus:ring-[#085447]/10 transition"
                />
              </div>

              <select
                aria-label="Sort students"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
              >
                <option value="roll">Sort: Roll No</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="admission">Sort: Admission No</option>
                <option value="attendance_desc">Sort: Attendance High–Low</option>
                <option value="attendance_asc">Sort: Attendance Low–High</option>
              </select>
            </div>

            <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
              <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
                Total: <strong className="text-[#085447]">{filteredStudents.length}</strong>
              </span>
            </div>
          </div>

          {filteredStudents.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs font-semibold text-slate-400 bg-white">
              No enrolled students found matching your search or filter.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#EAF6F2]/60 text-[10px] font-extrabold uppercase tracking-wider text-[#085447] border-b border-slate-200">
                      <th className="py-3 px-4">Roll No</th>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Admission No</th>
                      <th className="py-3 px-4">Attendance</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {paginatedStudents.map((stu) => {
                      const attVal =
                        stu.attendance_percentage !== null &&
                        stu.attendance_percentage !== undefined
                          ? Number(stu.attendance_percentage)
                          : null;
                      const initials = (stu.full_name || 'ST')
                        .split(' ')
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((part) => part[0])
                        .join('')
                        .toUpperCase();

                      return (
                        <tr
                          key={stu.student_id}
                          onClick={() => setSelectedStudent(stu)}
                          className="hover:bg-emerald-50/45 transition cursor-pointer group"
                        >
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 font-mono font-bold text-slate-800 text-[11px]">
                              {stu.roll_number || '—'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-xl bg-teal-50 border border-teal-200/70 text-[#085447] font-black text-[11px] flex items-center justify-center shrink-0">
                                {initials}
                              </div>
                              <span className="font-bold text-slate-900 group-hover:text-[#085447] transition">
                                {stu.full_name}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                            {stu.admission_number || '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {attVal !== null ? (
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-mono font-bold text-[11px] border ${
                                  attVal >= 75
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {attVal}%
                              </span>
                            ) : (
                              <span className="font-mono text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedStudent(stu);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-[11px] font-bold shadow-2xs transition cursor-pointer"
                            >
                              <span>View</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 bg-[#F8FAF9] border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <p className="text-slate-500 font-medium">
                  Showing{' '}
                  <strong className="text-slate-800">
                    {(safePage - 1) * PAGE_SIZE + 1}
                  </strong>{' '}
                  to{' '}
                  <strong className="text-slate-800">
                    {Math.min(safePage * PAGE_SIZE, filteredStudents.length)}
                  </strong>{' '}
                  of <strong className="text-slate-800">{filteredStudents.length}</strong> students
                </p>

                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>

                  {pageNumbers.map((pageNum, idx) => {
                    const prevNum = pageNumbers[idx - 1];
                    const showEllipsis = prevNum && pageNum - prevNum > 1;
                    return (
                      <React.Fragment key={pageNum}>
                        {showEllipsis && (
                          <span className="px-1.5 text-slate-400 font-bold">…</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setCurrentPage(pageNum)}
                          className={`min-w-[32px] h-8 px-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                            safePage === pageNum
                              ? 'bg-[#085447] text-white shadow-2xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {pageNum}
                        </button>
                      </React.Fragment>
                    );
                  })}

                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}