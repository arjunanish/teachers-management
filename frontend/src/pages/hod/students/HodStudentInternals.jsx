import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Download,
  CheckCircle2,
  Loader2,
  Save,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';

export default function HodStudentInternals() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals', active: true },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState([]);

  const [selectedBatch, setSelectedBatch] = useState(
    searchParams.get('batch') || location.state?.batch || ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [isPublished, setIsPublished] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [loading, setLoading] = useState(true);
  const [marksLoading, setMarksLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchAdminCohorts = async () => {
      try {
        setLoading(true);
        const [govRes, basketRes, classRes] = await Promise.all([
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService.getCourseBaskets({ is_active: true }).catch(() => []),
          hodService.getClasses().catch(() => []),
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
          if (allowedPairs.size > 0) {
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
            course_code: matchedClass?.course?.code || 'DEPT',
          };
        });

        setCohorts(formatted);

        if (formatted.length > 0) {
          const validBatch =
            selectedBatch && formatted.some((c) => c.batch_name === selectedBatch)
              ? selectedBatch
              : formatted[0].batch_name;
          setSelectedBatch(validBatch);

          const semsForBatch = formatted
            .filter((c) => c.batch_name === validBatch)
            .map((c) => String(c.sem_number));

          if (!selectedSemester || !semsForBatch.includes(String(selectedSemester))) {
            setSelectedSemester(semsForBatch[0] || '');
          }
        } else {
          setSelectedBatch('');
          setSelectedSemester('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load internal assessment context:', err);
        if (isMounted) setLoading(false);
      }
    };

    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, []);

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
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  const currentCohort = useMemo(() => {
    return (
      cohorts.find(
        (c) => c.batch_name === selectedBatch && String(c.sem_number) === String(selectedSemester)
      ) || null
    );
  }, [cohorts, selectedBatch, selectedSemester]);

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

  // Fetch Real Subjects Configured in Basket for Current Cohort (Zero Dummy Subjects)
  useEffect(() => {
    if (!currentCohort?.class_id || !selectedSemester) {
      setSubjects([]);
      setSelectedSubjectId('');
      return;
    }
    let isMounted = true;
    hodService
      .getCourseBasketByContext({
        academic_class_id: currentCohort.class_id,
        semester: selectedSemester,
      })
      .then((res) => {
        if (!isMounted) return;
        const activeSubs = (res?.allocated_subjects || res?.subjects || []).filter(
          (s) => s.is_active !== false
        );
        const mappedSubs = activeSubs.map((s) => ({
          id: String(s.subject_id || s.id),
          code: s.code || s.subject_code,
          name: s.name || s.subject_name,
          faculty_name: s.assigned_teacher_name || s.teacher_name || 'Not assigned yet',
        }));
        setSubjects(mappedSubs);
        setSelectedSubjectId(mappedSubs.length > 0 ? mappedSubs[0].id : '');
      })
      .catch(() => {
        if (isMounted) {
          setSubjects([]);
          setSelectedSubjectId('');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [currentCohort?.class_id, selectedSemester]);

  const activeSubjectObj = useMemo(() => {
    return subjects.find((s) => String(s.id) === String(selectedSubjectId)) || null;
  }, [subjects, selectedSubjectId]);

  useEffect(() => {
    if (!currentCohort?.class_id) {
      setStudents([]);
      setLoading(false);
      return;
    }
    let isMounted = true;
    setMarksLoading(true);
    setIsPublished(false);

    Promise.all([
      hodService.getStudentsByClass(currentCohort.class_id).catch(() => []),
      apiClient
        .get('/grading/marks/class-performance/', {
          params: { class_id: currentCohort.class_id },
        })
        .catch(() => null),
      selectedSubjectId
        ? apiClient
            .get('/grading/assessments/', {
              params: {
                academic_class_id: currentCohort.class_id,
                subject_id: selectedSubjectId,
              },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([resStudents, perfRes, assessRes]) => {
        if (!isMounted) return;
        const list = Array.isArray(resStudents)
          ? resStudents
          : resStudents?.results || resStudents?.students || [];

        const perfMap = {};
        (perfRes?.data?.students || []).forEach((ps) => {
          if (ps.enrollment_id) perfMap[String(ps.enrollment_id)] = ps;
          if (ps.student_id) perfMap[String(ps.student_id)] = ps;
        });

        const assessments = Array.isArray(assessRes?.data)
          ? assessRes.data
          : assessRes?.data?.results || [];
        if (assessments.length > 0) {
          const firstAss = assessments[0];
          if (firstAss.status === 'LOCKED' || firstAss.status === 'APPROVED') {
            setIsPublished(true);
          }
        }

        const mapped = list.map((s, index) => {
          const roll =
            s.studentId || s.admission_number || s.roll_number || `STU-${s.id || index + 1}`;
          const fullName =
            s.name ||
            (s.first_name
              ? `${s.first_name} ${s.last_name || ''}`.trim()
              : `Student ${index + 1}`);

          const key1 = String(s.enrollment_id || s.id || '');
          const key2 = String(s.student_id || roll || '');
          const ps = perfMap[key1] || perfMap[key2] || {};

          const curInternal = selectedSubjectId
            ? ps.subject_internals?.[String(selectedSubjectId)]
            : null;
          const testMark =
            curInternal?.test !== undefined && curInternal?.test !== null
              ? curInternal.test
              : null;
          const assignmentMark =
            curInternal?.assignment !== undefined && curInternal?.assignment !== null
              ? curInternal.assignment
              : null;
          const attendanceMark =
            curInternal?.attendance !== undefined && curInternal?.attendance !== null
              ? curInternal.attendance
              : null;

          const hasAny =
            testMark !== null || assignmentMark !== null || attendanceMark !== null;
          const total = hasAny
            ? (testMark || 0) + (assignmentMark || 0) + (attendanceMark || 0)
            : null;
          const status = hasAny ? 'Graded' : 'Draft';

          return {
            ...s,
            id: s.id || index + 1,
            studentId: roll,
            name: fullName,
            test: testMark,
            assignment: assignmentMark,
            attendance: attendanceMark,
            total,
            status,
          };
        });

        setStudents(mapped);
        setCurrentPage(1);
      })
      .catch(() => {
        if (isMounted) setStudents([]);
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
          setMarksLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [currentCohort?.class_id, selectedSubjectId]);

  const metrics = useMemo(() => {
    const total = students.length;
    const graded = students.filter((s) => s.status === 'Graded');
    const draftCount = total - graded.length;
    const sum = graded.reduce((acc, curr) => acc + (curr.total || 0), 0);
    const avg = graded.length > 0 ? (sum / graded.length).toFixed(1) : '0.0';
    return {
      total,
      gradedCount: graded.length,
      draftCount,
      average: avg,
    };
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q || s.name?.toLowerCase().includes(q) || s.studentId?.toLowerCase().includes(q);
      const matchStatus =
        statusFilter === 'ALL' || s.status.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const handlePublishMarks = async () => {
    if (!currentCohort?.class_id || !selectedSubjectId) return;
    if (metrics.draftCount > 0) {
      if (
        !window.confirm(
          `There are still ${metrics.draftCount} draft records pending completion. Publish internal marks anyway?`
        )
      ) {
        return;
      }
    }
    try {
      const assessRes = await apiClient
        .get('/grading/assessments/', {
          params: {
            academic_class_id: currentCohort.class_id,
            subject_id: selectedSubjectId,
          },
        })
        .catch(() => null);
      const assessments = Array.isArray(assessRes?.data)
        ? assessRes.data
        : assessRes?.data?.results || [];
      if (assessments.length > 0) {
        for (const ass of assessments) {
          await apiClient.post(`/grading/assessments/${ass.id}/approve/`).catch(() => null);
        }
      }
      setIsPublished(true);
      setActionMsg({ type: 'success', text: 'Internal marks approved and synced to Student portal.' });
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      console.error('Failed to publish marks:', err);
      setActionMsg({ type: 'error', text: 'Failed to publish marks to server.' });
      setTimeout(() => setActionMsg(null), 4000);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = [
      'Student ID',
      'Student Name',
      'Test / 10',
      'Assignment / 5',
      'Attendance / 5',
      'Total / 20',
      'Status',
    ];
    const rows = filteredStudents.map((s) => [
      s.studentId,
      `"${s.name}"`,
      s.test !== null ? s.test : '—',
      s.assignment !== null ? s.assignment : '—',
      s.attendance !== null ? s.attendance : '—',
      s.total !== null ? s.total : '—',
      s.status,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `Internal_Marks_${activeSubjectObj?.code || 'Subject'}_${selectedBatch || ''}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (currentCohort?.class_id) params.set('classId', String(currentCohort.class_id));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: currentCohort?.class_id,
        batch: selectedBatch,
        semester: selectedSemester,
      },
    });
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 px-3 sm:px-0 font-sans text-slate-800">
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/hod/students')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Internals
          </h1>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            Review component marks and publish internal assessment totals.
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
            onClick={handlePublishMarks}
            disabled={!selectedSubjectId || students.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Publish marks
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="border-b border-slate-200/80 pt-1">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {SUB_NAV_TABS.map((tab) => {
            const isActive = tab.label === 'Internals';
            return (
              <button
                key={tab.label}
                onClick={() => {
                  if (tab.label !== 'Internals') navigateWithContext(tab.path);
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

      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* Assessment Context Card */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Assessment context</h3>
            <p className="text-[11px] text-slate-400">
              Batch {selectedBatch || '—'} · Semester {selectedSemester || '—'}
            </p>
          </div>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
              isPublished
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            {isPublished ? 'Published' : 'Unpublished'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-teal-700 cursor-pointer"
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

          <div>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-teal-700 cursor-pointer"
            >
              {availableSemesters.length === 0 ? (
                <option value="">No Semesters Enabled</option>
              ) : (
                availableSemesters.map((semNum) => (
                  <option key={semNum} value={semNum}>
                    Semester {semNum}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
            >
              {subjects.length === 0 ? (
                <option value="">No subjects configured in basket</option>
              ) : (
                subjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.code} - {sub.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <div className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 truncate">
              Class · {currentCohort?.course_code || 'DEPT'} S{selectedSemester || '—'}
            </div>
          </div>
        </div>

        <div className="pt-1 text-[11px] text-slate-400 font-medium">
          Faculty:{' '}
          <strong className="text-slate-700">
            {activeSubjectObj?.faculty_name || 'Not assigned yet'}
          </strong>{' '}
          · Assessment: Test 10 + Assignment 5 + Attendance 5 = 20 marks
        </div>
      </div>

      {/* 4 Summary Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Enrolled students</span>
          <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
          <p className="text-[10px] text-slate-400">
            {selectedBatch || '—'} · Sem {selectedSemester || '—'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Graded</span>
          <h3 className="text-3xl font-black text-emerald-600 leading-none">
            {metrics.gradedCount}
          </h3>
          <p className="text-[10px] text-slate-400">Ready for review</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Draft</span>
          <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.draftCount}</h3>
          <p className="text-[10px] text-slate-400">Pending completion</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Class average</span>
          <h3 className="text-3xl font-black text-[#0f766e] leading-none">
            {metrics.average} / 20
          </h3>
          <p className="text-[10px] text-slate-400">Across {metrics.gradedCount} graded records</p>
        </div>
      </div>

      {/* Student Assessment Marks Table */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Student assessment marks</h3>
            <p className="text-xs text-slate-400">
              Review component marks submitted by subject faculty before publishing.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-2.5">
          <div className="relative flex-1 w-full">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder="Search student name or ID"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">Status - All</option>
            <option value="GRADED">Status - Graded</option>
            <option value="DRAFT">Status - Draft</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('ALL');
              setCurrentPage(1);
            }}
            className="w-full sm:w-auto px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            Reset filters
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs table-auto">
            <thead>
              <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                <th className="pb-3 px-3">Student / ID</th>
                <th className="pb-3 px-3">Test / 10</th>
                <th className="pb-3 px-3">Assignment / 5</th>
                <th className="pb-3 px-3">Attendance / 5</th>
                <th className="pb-3 px-3">Total / 20</th>
                <th className="pb-3 px-3 text-right pr-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading || marksLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                    Loading internal marks register...
                  </td>
                </tr>
              ) : paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    No students or internal marks found for this cohort.
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s) => (
                  <tr key={s.studentId} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-3">
                      <p className="font-bold text-slate-900">{s.name}</p>
                      <p className="font-mono text-[10.5px] text-slate-400">{s.studentId}</p>
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.test !== null ? s.test : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.assignment !== null ? s.assignment : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono text-slate-700 font-semibold">
                      {s.attendance !== null ? s.attendance : '—'}
                    </td>

                    <td className="py-3 px-3 font-mono font-bold text-slate-900">
                      {s.total !== null ? s.total : '—'}
                    </td>

                    <td className="py-3 px-3 text-right pr-3">
                      <span
                        className={`text-[11px] font-bold ${
                          s.status === 'Graded' ? 'text-emerald-600' : 'text-amber-600'
                        }`}
                      >
                        {s.status}
                      </span>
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
  );
}