import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Download,
  FileText,
  ArrowUpRight,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';
import MarksResultSheet from '../../../components/marks/MarksResultSheet';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaMarksSheet from '../../pg/mba/student/MbaMarksSheet';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaSemesterMemorandum from '../../pg/mca/student/McaSemesterMemorandum';

export default function HodStudentResults({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const isEmbeddedReadOnly = Boolean(isReadOnlyMode && filterContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        stream: hodStream,
        contextData: filterContext,
      }),
    [user, hodStream, filterContext]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        stream: hodStream,
        contextData: filterContext,
      }),
    [user, hodStream, filterContext]
  );

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results', active: true },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState(
    searchParams.get('batch') || location.state?.batch || ''
  );
  const [selectedResultSemester, setSelectedResultSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );

  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(location.state?.student || null);

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const deptCode = user?.department_code || user?.department?.code || 'BCA';

  useEffect(() => {
    let isMounted = true;
    const fetchAdminCohorts = async () => {
      try {
        setLoading(true);
        const levelParams = filterContext?.academic_level
          ? { academic_level: filterContext.academic_level }
          : {};
        const [govRes, basketRes, classRes] = await Promise.all([
          hodService.getHodEnabledGovernance(levelParams).catch(() => []),
          hodService.getCourseBaskets({ is_active: true, ...levelParams }).catch(() => []),
          hodService.getClasses(levelParams).catch(() => []),
        ]);

        if (!isMounted) return;

        const govList = Array.isArray(govRes) ? govRes : [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];
        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];

        const allowedPairs = new Set();
        govList.forEach((g) => {
          (g.enabled_semesters || []).forEach((s) => {
            allowedPairs.add(`${g.name}::${Number(s)}`);
          });
        });

        const filteredBaskets = rawBaskets.filter((b) => {
          const bName = b.admission_batch || b.academic_year_name;
          if (!bName || bName === 'College Level') return false;
          if (govList.length > 0) {
            return allowedPairs.has(`${bName}::${Number(b.semester_number)}`);
          }
          return true;
        });

        const formatted = filteredBaskets.map((b) => {
          const clsId = String(b.academic_class || b.academic_class_id || b.id);
          const matchedClass = rawClasses.find((c) => String(c.id) === clsId);
          return {
            class_id: clsId,
            batch_name: b.admission_batch || b.academic_year_name || '',
            sem_number: Number(b.semester_number),
            course_code: matchedClass?.course?.code || deptCode,
          };
        });

        setCohorts(formatted);

        if (formatted.length > 0) {
          const ctxBatch = filterContext?.academic_year_name;
          const ctxSem = filterContext?.semester ? String(filterContext.semester) : '';
          const validBatch =
            ctxBatch && formatted.some((c) => c.batch_name === ctxBatch)
              ? ctxBatch
              : selectedBatch && formatted.some((c) => c.batch_name === selectedBatch)
              ? selectedBatch
              : formatted[0].batch_name;
          setSelectedBatch(validBatch);

          const semsForBatch = formatted
            .filter((c) => c.batch_name === validBatch)
            .map((c) => String(c.sem_number));

          if (ctxSem && semsForBatch.includes(ctxSem)) {
            setSelectedResultSemester(ctxSem);
          } else if (
            !selectedResultSemester ||
            !semsForBatch.includes(String(selectedResultSemester))
          ) {
            setSelectedResultSemester(semsForBatch[0] || '');
          }
        } else {
          setSelectedBatch('');
          setSelectedResultSemester('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load cohorts for results:', err);
        if (isMounted) setLoading(false);
      }
    };

    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, [deptCode]);

  useEffect(() => {
    if (!filterContext || cohorts.length === 0) return;
    const ctxBatch = filterContext.academic_year_name;
    if (ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) && selectedBatch !== ctxBatch) {
      setSelectedBatch(ctxBatch);
    }
    const targetBatch =
      ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) ? ctxBatch : selectedBatch;
    const ctxSem = filterContext.semester ? String(filterContext.semester) : '';
    const batchSems = cohorts
      .filter((c) => c.batch_name === targetBatch)
      .map((c) => String(c.sem_number));
    if (ctxSem && batchSems.includes(ctxSem) && String(selectedResultSemester) !== ctxSem) {
      setSelectedResultSemester(ctxSem);
    }
  }, [cohorts, filterContext?.academic_year_name, filterContext?.semester]);

  const availableBatches = useMemo(() => {
    return Array.from(new Set(cohorts.map((c) => c.batch_name)));
  }, [cohorts]);

  const availableSemesters = useMemo(() => {
    if (!selectedBatch) return [];
    return cohorts
      .filter((c) => c.batch_name === selectedBatch)
      .map((c) => c.sem_number)
      .sort((a, b) => a - b);
  }, [cohorts, selectedBatch]);

  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (
        !selectedResultSemester ||
        !availableSemesters.includes(Number(selectedResultSemester))
      ) {
        setSelectedResultSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedResultSemester('');
    }
  }, [availableSemesters, selectedResultSemester]);

  const currentCohort = useMemo(() => {
    return (
      cohorts.find(
        (c) =>
          c.batch_name === selectedBatch &&
          String(c.sem_number) === String(selectedResultSemester)
      ) || null
    );
  }, [cohorts, selectedBatch, selectedResultSemester]);

  useEffect(() => {
    if (currentCohort) {
      setSearchParams(
        {
          batch: currentCohort.batch_name,
          semester: String(currentCohort.sem_number),
          classId: String(currentCohort.class_id),
        },
        { replace: true }
      );
    }
  }, [currentCohort, setSearchParams]);

  useEffect(() => {
    if (!currentCohort?.class_id) {
      setStudents([]);
      setLoading(false);
      return;
    }
    let isMounted = true;
    setLoading(true);

    hodService
      .getStudentsByClass(currentCohort.class_id)
      .then((res) => {
        if (!isMounted) return;
        const list = Array.isArray(res) ? res : res?.results || res?.students || [];
        const mapped = list.map((s, index) => {
          const roll =
            s.studentId || s.admission_number || s.roll_number || `STU-${s.id || index + 1}`;
          const fullName =
            s.name ||
            (s.first_name
              ? `${s.first_name} ${s.last_name || ''}`.trim()
              : `Student ${index + 1}`);

          return {
            ...s,
            id: s.id || index + 1,
            studentId: roll,
            name: fullName,
            className: `${currentCohort.course_code} S${selectedResultSemester}`,
            status: s.status || 'Active',
          };
        });

        setStudents(mapped);
        setCurrentPage(1);

        setSelectedStudent((prev) => {
          if (!prev) return null;
          return (
            mapped.find(
              (st) => String(st.id) === String(prev.id) || st.studentId === prev.studentId
            ) || null
          );
        });
      })
      .catch(() => {
        if (isMounted) setStudents([]);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [currentCohort?.class_id, currentCohort?.course_code, selectedResultSemester]);

  const selectedStudentTargetId =
    selectedStudent?.student_id ||
    selectedStudent?.uuid ||
    selectedStudent?.id ||
    selectedStudent?.studentId;

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q || s.name?.toLowerCase().includes(q) || s.studentId?.toLowerCase().includes(q);
      const matchStatus =
        statusFilter === 'ALL' || s.status?.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const currentIndex = useMemo(() => {
    if (!selectedStudent) return -1;
    return students.findIndex((s) => String(s.studentId) === String(selectedStudent.studentId));
  }, [students, selectedStudent]);

  const nextStudent = useMemo(() => {
    if (currentIndex >= 0 && currentIndex < students.length - 1) {
      return students[currentIndex + 1];
    }
    return null;
  }, [students, currentIndex]);

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = ['Student ID', 'Student Name', 'Batch', 'Semester', 'Status'];
    const rows = filteredStudents.map((s) => [
      s.studentId,
      `"${s.name}"`,
      selectedBatch,
      `Semester ${selectedResultSemester}`,
      s.status,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Student_Results_Summary_Sem_${selectedResultSemester}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedResultSemester) params.set('semester', String(selectedResultSemester));
    if (currentCohort?.class_id) params.set('classId', String(currentCohort.class_id));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: currentCohort?.class_id,
        batch: selectedBatch,
        semester: selectedResultSemester,
        student: selectedStudent,
      },
    });
  };

  return (
    <div className={`w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col font-sans text-slate-800 ${isEmbeddedReadOnly ? 'gap-3 pb-4 px-0' : 'gap-4 pb-12 px-3 sm:px-0'}`}>
      {(!isEmbeddedReadOnly || selectedStudent) && (
        <div className="flex items-center justify-between">
          {selectedStudent ? (
            <button
              onClick={() => setSelectedStudent(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students Roster
            </button>
          ) : (
            <button
              onClick={() => navigate('/hod/students')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
            </button>
          )}
        </div>
      )}

      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
              STUDENT MANAGEMENT
            </p>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Results</h1>
            <p className="text-xs text-slate-400 font-medium">
              Semester performance, course grades and official academic outcomes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredStudents.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> Download statement
            </button>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = tab.label === 'Results';
              return (
                <button
                  key={tab.label}
                  onClick={() => {
                    if (tab.label !== 'Results') navigateWithContext(tab.path);
                  }}
                  className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                    isActive
                      ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-100 text-teal-900 font-black text-sm flex items-center justify-center shrink-0 border border-teal-200">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>

              <div>
                <h2 className="text-lg font-black text-slate-900 leading-snug">
                  {selectedStudent.name}
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  {selectedStudent.studentId} · Batch {selectedBatch} · Semester{' '}
                  {selectedResultSemester}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-start sm:self-auto">
              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                Active student
              </span>

              <select
                value={selectedResultSemester}
                onChange={(e) => setSelectedResultSemester(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer focus:ring-1 focus:ring-teal-500"
              >
                {availableSemesters.map((sNum) => (
                  <option key={sNum} value={sNum}>
                    Semester {sNum}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isMbaPg ? (
            <MbaMarksSheet
              studentId={selectedStudentTargetId}
              initialSemester={selectedResultSemester || 'ALL'}
              title={`Semester ${selectedResultSemester || ''} PG MBA Marks Sheet`}
            />
          ) : isMcaPg ? (
            <McaSemesterMemorandum
              studentId={selectedStudentTargetId}
              initialSemester={selectedResultSemester || 1}
            />
          ) : (
            <MarksResultSheet
              studentId={selectedStudentTargetId}
              initialSemester={selectedResultSemester || ''}
              initialSubjectId="ALL"
              allowSubjectFilter={true}
              title={`Semester ${selectedResultSemester || ''} Official FYUGP Marks (CCA & ESE)`}
            />
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-2xs space-y-2">
            <div className={`grid grid-cols-1 ${isEmbeddedReadOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-2.5`}>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search student name or ID"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              {!isEmbeddedReadOnly && (
                <div>
                  <select
                    value={selectedBatch}
                    onChange={(e) => setSelectedBatch(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                  >
                    {availableBatches.length === 0 ? (
                      <option value="">No Active Batches</option>
                    ) : (
                      availableBatches.map((b) => (
                        <option key={b} value={b}>
                          Batch · {b}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {!isEmbeddedReadOnly && (
                <div>
                  <select
                    value={selectedResultSemester}
                    onChange={(e) => setSelectedResultSemester(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer"
                  >
                    {availableSemesters.length === 0 ? (
                      <option value="">No Semesters Enabled</option>
                    ) : (
                      availableSemesters.map((sNum) => (
                        <option key={sNum} value={sNum}>
                          Semester {sNum}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              <div>
                <select
                  value={selectedStudent?.studentId || ''}
                  onChange={(e) => {
                    const target = students.find((s) => s.studentId === e.target.value);
                    if (target) setSelectedStudent(target);
                  }}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-teal-800 outline-none cursor-pointer"
                >
                  <option value="">Choose student record...</option>
                  {students.map((s) => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.name} - {s.studentId}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span>
                Showing {students.length} students enrolled in {selectedBatch || '—'} · Semester{' '}
                {selectedResultSemester || '—'}
              </span>
              {nextStudent && (
                <button
                  type="button"
                  onClick={() => setSelectedStudent(nextStudent)}
                  className="font-bold text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  Next: {nextStudent.name} →
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Students List</h3>
                <p className="text-xs text-slate-400">Performance evaluation roster</p>
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full sm:w-44 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Status - All</option>
                <option value="ACTIVE">Status - Active</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3">Student ID</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={3} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading student results register...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-12 text-center text-slate-400">
                        No students enrolled in {selectedBatch || '—'} Semester{' '}
                        {selectedResultSemester || '—'} yet.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s) => (
                      <tr
                        key={s.studentId}
                        onClick={() => setSelectedStudent(s)}
                        className="hover:bg-slate-50/60 cursor-pointer transition"
                      >
                        <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700">
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">{s.name}</td>
                        <td className="py-3 px-3 text-right pr-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedStudent(s);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                          >
                            View result <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of{' '}
                {filteredStudents.length} records
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                        currentPage === pageNum
                          ? 'bg-teal-50 text-teal-800 border border-teal-300'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}