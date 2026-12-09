import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Building2,
  Layers,
  Users,
  Search,
  ChevronRight,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Eye,
  GraduationCap,
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import StudentProgressReportBoxes from './StudentProgressReportBoxes';

/**
 * Shared cohort -> batch -> student drilldown for Square-Box Progress Reports.
 * Strictly enforces read-only viewing and real PostgreSQL data.
 */
export default function ProgressReportExplorer({
  role = 'PRINCIPAL',
  externalDepartmentId = null,
  onDepartmentChange = null,
  showDepartmentSelector = false,
  startAtStudents = false,
  onBack = null,
  backLabel = 'Back',
}) {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [error, setError] = useState('');

  const [departments, setDepartments] = useState([]);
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

  useEffect(() => {
    if (externalDepartmentId && String(externalDepartmentId) !== String(selectedDeptId)) {
      setSelectedDeptId(String(externalDepartmentId));
      setSelectedBatch(null);
      setSelectedStudent(null);
    }
  }, [externalDepartmentId, selectedDeptId]);

  const fetchCohorts = useCallback(
    async ({ deptId = null, classId = null, year = filterYear, sem = filterSemester, sort = sortBy } = {}) => {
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

        const params = {};
        if (deptId) params.department_id = deptId;
        if (classId) params.academic_class_id = classId;
        if (year) params.academic_year = year;
        if (sem) params.semester = sem;
        if (sort) params.sort_by = sort;

        const res = await apiClient.get('/students/progress-report/cohorts/', { params });
        const payload = res.data || {};

        if (Array.isArray(payload.departments) && payload.departments.length > 0) {
          setDepartments(payload.departments);
        }
        if (payload.selected_department_id && !deptId) {
          setSelectedDeptId(String(payload.selected_department_id));
        }

        if (Array.isArray(payload.available_academic_years)) {
          setAvailableYears(payload.available_academic_years);
        }
        if (Array.isArray(payload.available_semesters)) {
          setAvailableSemesters(payload.available_semesters);
        }

        const batchList = Array.isArray(payload.batches) ? payload.batches : [];
        setBatches(batchList);

        const stuList = Array.isArray(payload.students) ? payload.students : [];
        setStudents(stuList);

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
    [authLoading, isAuthenticated, user, startAtStudents, filterYear, filterSemester, sortBy]
  );

  useEffect(() => {
    if (authLoading) return;
    setSelectedStudent(null);
    fetchCohorts({ deptId: externalDepartmentId || selectedDeptId || null });
  }, [authLoading, isAuthenticated, externalDepartmentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectDept = (nextDeptId) => {
    setSelectedDeptId(nextDeptId);
    setSelectedBatch(null);
    setSelectedStudent(null);
    setFilterYear('');
    setFilterSemester('');
    setSearchQuery('');
    if (typeof onDepartmentChange === 'function') {
      onDepartmentChange(nextDeptId);
    }
    fetchCohorts({ deptId: nextDeptId, year: '', sem: '' });
  };

  const handleSelectBatch = (batch) => {
    setSelectedBatch(batch);
    setSelectedStudent(null);
    setSearchQuery('');
    fetchCohorts({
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

  if (selectedStudent) {
    return (
      <StudentProgressReportBoxes
        studentId={selectedStudent.student_id}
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
      {/* Header & Top Department Filter (Principal standalone or contextual header) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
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
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 tracking-tight">
                  Student Progress Reports
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                  <Eye className="w-3 h-3 text-[#085447]" />
                  View Only
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium">
                {selectedBatch
                  ? `${selectedBatch.batch_label} · Click any student to view semester progress boxes`
                  : role === 'CLASS_TEACHER'
                  ? 'Select a student from your class list to inspect reached semester internal marks'
                  : 'Select a batch cohort to view students and open individual square-box progress reports'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {showDepartmentSelector && departments.length > 0 && (
              <div className="min-w-[210px]">
                <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  <Building2 className="w-3 h-3 text-[#085447]" />
                  <span>Department</span>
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
                    fetchCohorts({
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
                    fetchCohorts({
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

        {/* Batch Switcher / Back to Batches when viewing students inside a Batch */}
        {selectedBatch && !startAtStudents && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setSelectedBatch(null);
                setSearchQuery('');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Batches ({batches.length})</span>
            </button>

            <span className="text-xs font-bold text-[#085447]">
              Active Cohort: {selectedBatch.batch_label} (Sem {selectedBatch.active_semester})
            </span>
          </div>
        )}

        {/* Class Teacher cohort selector when a teacher has multiple years in their batch */}
        {startAtStudents && batches.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Class Cohort:
            </span>
            {batches.map((b) => {
              const active = String(selectedBatch?.academic_class_id) === String(b.academic_class_id);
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
          <p className="text-xs font-bold">Loading batches and student rosters...</p>
        </div>
      ) : !selectedBatch && !startAtStudents ? (
        /* Step 1 (Principal / HOD): Batches Grid */
        batches.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-1.5">
            <Layers className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No active batches found</p>
            <p className="text-xs text-slate-400">
              No Admin-enabled active cohorts exist for this department yet.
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
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Sem {batch.active_semester}
                  </span>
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
        /* Step 2: Students List -> Click Student to open Square-Box Progress Report */
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search by student name, roll or admission no..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447]"
                />
              </div>

              <select
                aria-label="Sort students"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
              >
                <option value="roll">Sort: Roll No</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="admission">Sort: Admission No</option>
                <option value="attendance_desc">Sort: Attendance High–Low</option>
                <option value="attendance_asc">Sort: Attendance Low–High</option>
              </select>
            </div>
            <span className="text-xs font-bold text-slate-500">
              Showing {filteredStudents.length} of {students.length} students
            </span>
          </div>

          {filteredStudents.length === 0 ? (
            <div className="py-10 text-center text-xs font-semibold text-slate-400 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              No enrolled students found in this batch cohort.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="py-2.5 px-3">Roll No</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Admission No</th>
                    <th className="py-2.5 px-3">Attendance</th>
                    <th className="py-2.5 px-3 text-right">Progress Report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((stu) => (
                    <tr
                      key={stu.student_id}
                      onClick={() => setSelectedStudent(stu)}
                      className="hover:bg-emerald-50/40 transition cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                        {stu.roll_number || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {stu.full_name}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">
                        {stu.admission_number || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#085447]">
                        {stu.attendance_percentage !== null && stu.attendance_percentage !== undefined
                          ? `${stu.attendance_percentage}%`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStudent(stu);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#085447] hover:bg-[#064237] text-white text-[11px] font-bold transition cursor-pointer"
                        >
                          <span>Open Report</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
