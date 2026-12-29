import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  Plus,
  Search,
  Edit3,
  Loader2,
  CheckCircle2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';
import { useResolvedReadOnly } from '../../../context/HodStreamContext';

export default function HodStudentDisciplinary({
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

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary', active: true },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(
    searchParams.get('classId') || location.state?.classId || ''
  );
  const [students, setStudents] = useState([]);
  const [records, setRecords] = useState([]);
  const [selectedRecordId, setSelectedRecordId] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('ALL');
  const [selectedSeverityFilter, setSelectedSeverityFilter] = useState('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL');

  const [loading, setLoading] = useState(true);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 6;

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addFormData, setAddFormData] = useState({
    student_id: '',
    category: 'Classroom conduct',
    severity: 'Low',
    status: 'Open',
    reported_by: 'Department Faculty',
    case_advisor: '',
    description: '',
    resolution_notes: '',
  });
  const [submittingAdd, setSubmittingAdd] = useState(false);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editFormData, setEditFormData] = useState({});
  const [submittingEdit, setSubmittingEdit] = useState(false);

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
          if (allowedPairs.size > 0) {
            return allowedPairs.has(`${bName}::${Number(b.semester_number)}`);
          }
          return true;
        });

        const formatted = filteredBaskets
          .map((b) => {
            const clsId = String(b.academic_class || b.academic_class_id || b.id);
            const matchedClass = rawClasses.find((c) => String(c.id) === clsId);
            const sem = Number(b.semester_number);
            const batchName = b.admission_batch || b.academic_year_name || '';
            return {
              id: clsId,
              sem_number: sem,
              batch_name: batchName,
              course_code: matchedClass?.course?.code || 'DEPT',
              display_label: `Batch · ${batchName} (Semester ${sem})`,
            };
          })
          .sort((a, b) => b.sem_number - a.sem_number);

        const uniqueMap = new Map();
        formatted.forEach((item) => {
          const uniqueKey = `${item.id}::${item.sem_number}`;
          if (!uniqueMap.has(uniqueKey)) {
            uniqueMap.set(uniqueKey, item);
          }
        });
        const deduped = Array.from(uniqueMap.values());

        setCohorts(deduped);

        const paramBatch =
          filterContext?.academic_year_name || searchParams.get('batch') || location.state?.batch;
        const paramSem =
          filterContext?.semester || searchParams.get('semester') || location.state?.semester;

        if (deduped.length > 0) {
          const ctxMatch = filterContext
            ? deduped.find(
                (c) =>
                  (!paramBatch || c.batch_name === paramBatch) &&
                  (!paramSem || String(c.sem_number) === String(paramSem))
              ) ||
              deduped.find((c) => paramBatch && c.batch_name === paramBatch)
            : null;
          const exactMatch =
            ctxMatch ||
            deduped.find((c) => String(c.id) === String(selectedClassId)) ||
            (paramBatch && paramSem
              ? deduped.find(
                  (c) => c.batch_name === paramBatch && String(c.sem_number) === String(paramSem)
                )
              : null);

          setSelectedClassId(exactMatch ? String(exactMatch.id) : String(deduped[0].id));
        } else {
          setSelectedClassId('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load cohorts:', err);
        if (isMounted) setLoading(false);
      }
    };

    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!filterContext || cohorts.length === 0) return;
    const ctxBatch = filterContext.academic_year_name;
    const ctxSem = filterContext.semester ? String(filterContext.semester) : '';
    const match =
      cohorts.find(
        (c) =>
          (!ctxBatch || c.batch_name === ctxBatch) &&
          (!ctxSem || String(c.sem_number) === ctxSem)
      ) || cohorts.find((c) => ctxBatch && c.batch_name === ctxBatch);
    if (match && String(match.id) !== String(selectedClassId)) {
      setSelectedClassId(String(match.id));
    }
  }, [cohorts, filterContext?.academic_year_name, filterContext?.semester]);

  const activeCohort = useMemo(() => {
    return cohorts.find((c) => String(c.id) === String(selectedClassId)) || cohorts[0] || null;
  }, [cohorts, selectedClassId]);

  useEffect(() => {
    if (activeCohort) {
      setSearchParams(
        {
          batch: activeCohort.batch_name,
          semester: String(activeCohort.sem_number),
          classId: String(activeCohort.id),
        },
        { replace: true }
      );
    }
  }, [activeCohort, setSearchParams]);

  useEffect(() => {
    if (!selectedClassId) {
      setStudents([]);
      return;
    }
    let isMounted = true;

    hodService
      .getStudentsByClass(selectedClassId)
      .then((res) => {
        const list = Array.isArray(res) ? res : res?.results || res?.students || [];
        if (isMounted) {
          setStudents(list);
          if (list.length > 0) {
            setAddFormData((prev) => ({
              ...prev,
              student_id: String(list[0].id || list[0].student_id),
            }));
          }
        }
      })
      .catch(() => {
        if (isMounted) setStudents([]);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedClassId]);

  // Fetch Real Disciplinary Records Only (Zero Fabricated Records)
  const fetchRecords = useCallback(async () => {
    if (!selectedClassId) {
      setRecords([]);
      setLoading(false);
      return;
    }
    try {
      setRecordsLoading(true);
      let data = null;

      if (typeof hodService.getDisciplinaryRecords === 'function') {
        data = await hodService.getDisciplinaryRecords({
          academic_class: selectedClassId,
          ...(filterContext?.academic_level ? { academic_level: filterContext.academic_level } : {}),
        });
      } else {
        const res = await apiClient
          .get('/students/disciplinary/', {
            params: {
              academic_class: selectedClassId,
              ...(filterContext?.academic_level ? { academic_level: filterContext.academic_level } : {}),
            },
          })
          .catch(() => ({ data: null }));
        data = res.data;
      }

      const rawList = Array.isArray(data) ? data : data?.records || data?.results || [];
      const normalized = rawList.map((r) => ({
        id: r.id,
        record_id: r.record_id || `DR-${r.id}`,
        student_id: String(r.student_id || r.student || ''),
        name: r.student_name || r.name || 'Student',
        studentId: r.admission_number || r.studentId || '',
        class_name: r.class_name || `${activeCohort?.course_code || ''} S${activeCohort?.sem_number || ''}`,
        batch_name: r.batch_name || activeCohort?.batch_name || '',
        date: r.date || r.incident_date || '',
        incident_date: r.incident_date || r.date || '',
        category: r.category || 'Conduct',
        severity: r.severity || 'Low',
        status: r.status || 'Open',
        reported_by: r.reported_by || 'Department Faculty',
        case_advisor: r.case_advisor || '—',
        description: r.description || '',
        resolution_notes: r.resolution_notes || 'Pending review.',
        closed_date: r.closed_date || null,
      }));

      setRecords(normalized);
      setSelectedRecordId(normalized.length > 0 ? normalized[0].id : null);
      setCurrentPage(1);
    } catch (err) {
      console.error('Failed to load disciplinary records:', err);
      setRecords([]);
      setSelectedRecordId(null);
    } finally {
      setLoading(false);
      setRecordsLoading(false);
    }
  }, [selectedClassId, activeCohort, filterContext?.academic_level]);

  useEffect(() => {
    fetchRecords();
  }, [fetchRecords]);

  const metrics = useMemo(() => {
    const total = records.length;
    const openCount = records.filter((r) => r.status === 'Open').length;
    const inReviewCount = records.filter((r) => r.status === 'In review').length;
    const resolvedCount = records.filter((r) => r.status === 'Resolved').length;
    return { total, openCount, inReviewCount, resolvedCount };
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.studentId.toLowerCase().includes(q) ||
        r.record_id.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q);

      const matchCategory =
        selectedCategoryFilter === 'ALL' ||
        r.category.toLowerCase() === selectedCategoryFilter.toLowerCase();
      const matchSeverity =
        selectedSeverityFilter === 'ALL' ||
        r.severity.toLowerCase() === selectedSeverityFilter.toLowerCase();
      const matchStatus =
        selectedStatusFilter === 'ALL' ||
        r.status.toLowerCase() === selectedStatusFilter.toLowerCase();

      return matchSearch && matchCategory && matchSeverity && matchStatus;
    });
  }, [
    records,
    searchQuery,
    selectedCategoryFilter,
    selectedSeverityFilter,
    selectedStatusFilter,
  ]);

  const totalPages = Math.ceil(filteredRecords.length / pageSize) || 1;
  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, currentPage, pageSize]);

  const activeRecord = useMemo(() => {
    return records.find((r) => r.id === selectedRecordId) || records[0] || null;
  }, [records, selectedRecordId]);

  const handleExportCSV = () => {
    if (filteredRecords.length === 0) return;
    const headers = [
      'Record ID',
      'Incident Date',
      'Student Name',
      'Student ID',
      'Category',
      'Severity',
      'Status',
      'Reported By',
      'Case Advisor',
    ];
    const rows = filteredRecords.map((r) => [
      r.record_id,
      `"${r.date}"`,
      `"${r.name}"`,
      r.studentId,
      `"${r.category}"`,
      r.severity,
      r.status,
      `"${r.reported_by}"`,
      `"${r.case_advisor}"`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `Disciplinary_Records_${activeCohort?.batch_name || ''}_${new Date()
        .toISOString()
        .slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!addFormData.student_id || !addFormData.description) {
      alert('Please fill all required fields.');
      return;
    }

    try {
      setSubmittingAdd(true);
      const payload = {
        student: addFormData.student_id,
        student_id: addFormData.student_id,
        academic_class: selectedClassId,
        category: addFormData.category,
        severity: addFormData.severity,
        status: addFormData.status,
        reported_by: addFormData.reported_by || 'Department Faculty',
        case_advisor: addFormData.case_advisor,
        description: addFormData.description,
        resolution_notes: addFormData.resolution_notes,
      };

      if (typeof hodService.createDisciplinaryRecord === 'function') {
        await hodService.createDisciplinaryRecord(payload);
      } else {
        await apiClient.post('/students/disciplinary/', payload);
      }

      setIsAddModalOpen(false);
      setActionMsg({ type: 'success', text: 'Disciplinary incident recorded successfully.' });
      setTimeout(() => setActionMsg(null), 3500);
      await fetchRecords();
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to save disciplinary record.');
    } finally {
      setSubmittingAdd(false);
    }
  };

  const handleOpenEdit = () => {
    if (!activeRecord) return;
    setEditFormData({
      severity: activeRecord.severity,
      status: activeRecord.status,
      resolution_notes: activeRecord.resolution_notes,
      case_advisor: activeRecord.case_advisor,
    });
    setIsEditModalOpen(true);
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!activeRecord) return;
    try {
      setSubmittingEdit(true);
      const payload = {
        severity: editFormData.severity,
        status: editFormData.status,
        resolution_notes: editFormData.resolution_notes,
        case_advisor: editFormData.case_advisor,
      };

      if (typeof hodService.updateDisciplinaryRecord === 'function') {
        await hodService.updateDisciplinaryRecord(activeRecord.id, payload);
      } else {
        await apiClient.patch(`/students/disciplinary/${activeRecord.id}/`, payload);
      }

      setIsEditModalOpen(false);
      setActionMsg({
        type: 'success',
        text: `Record ${activeRecord.record_id} updated successfully.`,
      });
      setTimeout(() => setActionMsg(null), 3500);
      await fetchRecords();
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to update record.');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (activeCohort?.batch_name) params.set('batch', activeCohort.batch_name);
    if (activeCohort?.sem_number) params.set('semester', String(activeCohort.sem_number));
    if (selectedClassId) params.set('classId', String(selectedClassId));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: selectedClassId,
        batch: activeCohort?.batch_name,
        semester: activeCohort?.sem_number,
      },
    });
  };

  return (
    <div className={`w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col font-sans text-slate-800 ${isEmbeddedReadOnly ? 'gap-3 pb-4 px-0' : 'gap-4 pb-12 px-3 sm:px-0'}`}>
      {!isEmbeddedReadOnly && (
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate('/hod/students')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        </div>
      )}

      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Disciplinary
            </h1>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Manage student conduct records, follow-ups and documented resolutions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredRecords.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" /> Export
            </button>

            {!isReadOnlyMode && (
              <button
                type="button"
                disabled={students.length === 0}
                onClick={() => setIsAddModalOpen(true)}
                className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Add record
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = tab.label === 'Disciplinary';
              return (
                <button
                  key={tab.label}
                  onClick={() => {
                    if (tab.label !== 'Disciplinary') navigateWithContext(tab.path);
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

      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* 4 Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Total records</span>
          <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
          <p className="text-[10px] text-slate-400">
            {activeCohort ? `${activeCohort.batch_name} · Sem ${activeCohort.sem_number}` : 'Cohort'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Open</span>
          <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.openCount}</h3>
          <p className="text-[10px] text-slate-400">Follow-up required</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">In review</span>
          <h3 className="text-3xl font-black text-sky-600 leading-none">{metrics.inReviewCount}</h3>
          <p className="text-[10px] text-slate-400">Awaiting advisor review</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Resolved</span>
          <h3 className="text-3xl font-black text-emerald-600 leading-none">
            {metrics.resolvedCount}
          </h3>
          <p className="text-[10px] text-slate-400">Resolution documented</p>
        </div>
      </div>

      {/* Conduct Records Table */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Conduct records</h3>
          <p className="text-xs text-slate-400">
            Showing {filteredRecords.length} record{filteredRecords.length === 1 ? '' : 's'}.
          </p>
        </div>

        <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEmbeddedReadOnly ? 'lg:grid-cols-4' : 'lg:grid-cols-5'} gap-2.5`}>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              type="text"
              placeholder="Search student or record ID"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
            />
          </div>

          {!isEmbeddedReadOnly && (
            <div>
              <select
                value={selectedClassId}
                onChange={(e) => {
                  setSelectedClassId(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                {cohorts.length === 0 ? (
                  <option value="">No Active Batches</option>
                ) : (
                  cohorts.map((cls) => (
                    <option key={`${cls.id}-${cls.sem_number}`} value={cls.id}>
                      {cls.display_label}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          <div>
            <select
              value={selectedCategoryFilter}
              onChange={(e) => {
                setSelectedCategoryFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">Category - All</option>
              <option value="Library policy">Library policy</option>
              <option value="Classroom conduct">Classroom conduct</option>
              <option value="Lab policy">Lab policy</option>
              <option value="Campus policy">Campus policy</option>
            </select>
          </div>

          <div>
            <select
              value={selectedSeverityFilter}
              onChange={(e) => {
                setSelectedSeverityFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">Severity - All</option>
              <option value="Low">Low</option>
              <option value="Moderate">Moderate</option>
              <option value="High">High</option>
            </select>
          </div>

          <div>
            <select
              value={selectedStatusFilter}
              onChange={(e) => {
                setSelectedStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">Status - All</option>
              <option value="Resolved">Status - Resolved</option>
              <option value="Open">Status - Open</option>
              <option value="In review">Status - In review</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs table-auto">
            <thead>
              <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                <th className="pb-3 px-3">Incident Date</th>
                <th className="pb-3 px-3">Student / ID</th>
                <th className="pb-3 px-3">Category</th>
                <th className="pb-3 px-3">Severity</th>
                <th className="pb-3 px-3">Status</th>
                <th className="pb-3 px-3 text-right pr-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading || recordsLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                    Loading conduct records...
                  </td>
                </tr>
              ) : paginatedRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    No disciplinary records logged for this cohort.
                  </td>
                </tr>
              ) : (
                paginatedRecords.map((r) => {
                  const isSelected = selectedRecordId === r.id;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedRecordId(r.id)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <td className="py-3 px-3 text-slate-600 font-medium">{r.date || '—'}</td>
                      <td className="py-3 px-3">
                        <p className="font-bold text-slate-900">{r.name}</p>
                        <p className="font-mono text-[10.5px] text-slate-400 font-bold">
                          {r.studentId}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{r.category}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-semibold ${
                            r.severity === 'Moderate' || r.severity === 'High'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {r.severity}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-bold">
                        <span
                          className={
                            r.status === 'Resolved'
                              ? 'text-emerald-600'
                              : r.status === 'Open'
                              ? 'text-amber-600'
                              : 'text-sky-600'
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right pr-3">
                        <span
                          className={`text-[11px] font-bold ${
                            isSelected ? 'text-[#0f766e]' : 'text-slate-500 hover:text-teal-700'
                          }`}
                        >
                          {isSelected ? 'Selected ↗' : 'View record ↗'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
          <span>
            {records.length} records · {metrics.resolvedCount} resolved, {metrics.openCount} open,{' '}
            {metrics.inReviewCount} in review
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

      {/* Selected Incident Details */}
      {activeRecord && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-fadeIn">
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">
                  Selected record · {activeRecord.record_id}
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                    activeRecord.status === 'Resolved'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : activeRecord.status === 'Open'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-sky-50 text-sky-700 border-sky-200'
                  }`}
                >
                  {activeRecord.status}
                </span>
              </div>

              <p className="text-xs font-semibold text-slate-600">
                {activeRecord.name} {activeRecord.studentId && `- ${activeRecord.studentId}`} ·{' '}
                {activeRecord.batch_name}
              </p>

              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Incident date</span>
                  <span className="font-bold text-slate-800">
                    {activeRecord.incident_date || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">
                    Category / Severity
                  </span>
                  <span className="font-bold text-slate-800">
                    {activeRecord.category} / {activeRecord.severity}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Reported by</span>
                  <span className="font-bold text-slate-800">{activeRecord.reported_by}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Case advisor</span>
                  <span className="font-bold text-slate-800">{activeRecord.case_advisor}</span>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed pt-2 border-t border-slate-100 font-medium">
                {activeRecord.description}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Resolution &amp; follow-up</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {activeRecord.closed_date
                    ? `Closed on ${activeRecord.closed_date}`
                    : 'Case status & resolution notes'}
                </p>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed font-medium">
                {activeRecord.resolution_notes}
              </p>
            </div>

            {!isReadOnlyMode && (
              <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleOpenEdit}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5 text-slate-500" /> Edit record
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add Record Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-teal-700" />
                  Log Disciplinary Record
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Record an incident or conduct advisory for {activeCohort?.batch_name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Select Student *</label>
                <select
                  required
                  value={addFormData.student_id}
                  onChange={(e) => setAddFormData({ ...addFormData, student_id: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none focus:border-teal-700 cursor-pointer"
                >
                  {students.map((s) => (
                    <option key={s.id || s.student_id} value={s.id || s.student_id}>
                      {s.name} ({s.studentId || s.admission_number})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Category *</label>
                  <select
                    value={addFormData.category}
                    onChange={(e) => setAddFormData({ ...addFormData, category: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="Library policy">Library policy</option>
                    <option value="Classroom conduct">Classroom conduct</option>
                    <option value="Lab policy">Lab policy</option>
                    <option value="Campus policy">Campus policy</option>
                    <option value="Academic integrity">Academic integrity</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Severity *</label>
                  <select
                    value={addFormData.severity}
                    onChange={(e) => setAddFormData({ ...addFormData, severity: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="Low">Low</option>
                    <option value="Moderate">Moderate</option>
                    <option value="High">High</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Status *</label>
                  <select
                    value={addFormData.status}
                    onChange={(e) => setAddFormData({ ...addFormData, status: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="Open">Open</option>
                    <option value="In review">In review</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Case Advisor</label>
                  <input
                    type="text"
                    placeholder="Advisor name"
                    value={addFormData.case_advisor}
                    onChange={(e) =>
                      setAddFormData({ ...addFormData, case_advisor: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Incident Description *</label>
                <textarea
                  required
                  rows={2}
                  placeholder="Describe the conduct incident..."
                  value={addFormData.description}
                  onChange={(e) =>
                    setAddFormData({ ...addFormData, description: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none resize-none"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Resolution &amp; Follow-up Notes
                </label>
                <textarea
                  rows={2}
                  placeholder="Document resolution outcome or next steps..."
                  value={addFormData.resolution_notes}
                  onChange={(e) =>
                    setAddFormData({ ...addFormData, resolution_notes: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingAdd}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {submittingAdd && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Record Modal */}
      {isEditModalOpen && activeRecord && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Edit3 className="w-4 h-4 text-teal-700" />
                  Edit Record · {activeRecord.record_id}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Update status, severity or resolution notes for {activeRecord.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Status</label>
                  <select
                    value={editFormData.status}
                    onChange={(e) => setEditFormData({ ...editFormData, status: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="Open">Open</option>
                    <option value="In review">In review</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Severity</label>
                  <select
                    value={editFormData.severity}
                    onChange={(e) => setEditFormData({ ...editFormData, severity: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none cursor-pointer"
                  >
                    <option value="Low">Low</option>
                    <option value="Moderate">Moderate</option>
                    <option value="High">High</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Case Advisor</label>
                <input
                  type="text"
                  value={editFormData.case_advisor || ''}
                  onChange={(e) =>
                    setEditFormData({ ...editFormData, case_advisor: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Resolution &amp; Follow-up Notes
                </label>
                <textarea
                  rows={3}
                  value={editFormData.resolution_notes || ''}
                  onChange={(e) =>
                    setEditFormData({ ...editFormData, resolution_notes: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {submittingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Update Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}