import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  Award,
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  BarChart3,
  Layers,
  Loader2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { parentService } from '../../api/parentService';
import MarksResultSheet from '../../components/marks/MarksResultSheet';
import InternalMarksDetailSheet from '../../components/marks/InternalMarksDetailSheet';
import StudentProgressReportBoxes from '../../components/progress/StudentProgressReportBoxes';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import MbaMarksSheet from '../pg/mba/parent/MbaMarksSheet';
import MbaProgressReport from '../pg/mba/parent/MbaProgressReport';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import McaSemesterMemorandum from '../pg/mca/parent/McaSemesterMemorandum';
import McaProgressReport from '../pg/mca/parent/McaProgressReport';

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

export default function ParentMarksResults() {
  const outletCtx = useOutletContext() || {};
  const activeChild = outletCtx?.activeChild || null;
  const activeChildId = activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = useMemo(() => {
    const t = String(searchParams.get('tab') || '').toUpperCase();
    if (t === 'RESULTS' || t === 'SEMESTER_RESULTS') return 'SEMESTER_RESULTS';
    if (t === 'PROGRESS' || t === 'PROGRESS_REPORT') return 'PROGRESS_REPORT';
    return 'INTERNAL';
  }, [searchParams]);

  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedResultSem, setSelectedResultSem] = useState('');
  const [marksData, setMarksData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Reset semester selections whenever the parent switches linked child
  useEffect(() => {
    setSelectedSemester('');
    setSelectedResultSem('');
    setMarksData(null);
  }, [activeChildId]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    if (nextTab === 'INTERNAL') {
      nextParams.delete('tab');
    } else if (nextTab === 'SEMESTER_RESULTS') {
      nextParams.set('tab', 'results');
    } else if (nextTab === 'PROGRESS_REPORT') {
      nextParams.set('tab', 'progress');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const fetchMarksAndResults = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setMarksData(null);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;
      if (selectedSemester) params.semester = selectedSemester;

      const res = await parentService.getMarksResults(params);
      setMarksData(res || null);

      const resolvedSem = res?.selected_semester ?? res?.current_semester;
      if (!selectedSemester && resolvedSem !== undefined && resolvedSem !== null) {
        setSelectedSemester(String(resolvedSem));
      }

      const semResults = Array.isArray(res?.semester_results) ? res.semester_results : [];
      if (!selectedResultSem) {
        if (semResults.length > 0) {
          setSelectedResultSem(String(semResults[semResults.length - 1].semester_number));
        } else if (resolvedSem !== undefined && resolvedSem !== null) {
          setSelectedResultSem(String(resolvedSem));
        }
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load marks and academic results.'
      );
      setMarksData(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear, selectedSemester, selectedResultSem]);

  useEffect(() => {
    fetchMarksAndResults();
  }, [fetchMarksAndResults]);

  const availableSemesters = useMemo(() => {
    const raw = Array.isArray(marksData?.available_semesters)
      ? marksData.available_semesters
      : [];
    return raw.map((s) => Number(s)).filter((n) => Number.isInteger(n) && n >= 1);
  }, [marksData]);

  const semesterResults = useMemo(() => {
    return Array.isArray(marksData?.semester_results) ? marksData.semester_results : [];
  }, [marksData]);

  const activeResultItem = useMemo(() => {
    if (!semesterResults.length) return null;
    const match = semesterResults.find(
      (sr) => String(sr.semester_number) === String(selectedResultSem)
    );
    return match || semesterResults[semesterResults.length - 1];
  }, [semesterResults, selectedResultSem]);

  const effectiveResultSem =
    activeResultItem?.semester_number ??
    (selectedResultSem ? Number(selectedResultSem) : null) ??
    marksData?.selected_semester ??
    1;

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        contextData: {
          academic_level: activeChild?.academic_level || marksData?.academic_level,
          department_code: activeChild?.department_code || marksData?.department_code,
          department_name: activeChild?.department_name || marksData?.department_name,
        },
      }),
    [activeChild, marksData]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        contextData: {
          academic_level: activeChild?.academic_level || marksData?.academic_level,
          department_code: activeChild?.department_code || marksData?.department_code,
          department_name: activeChild?.department_name || marksData?.department_name,
        },
      }),
    [activeChild, marksData]
  );

  if (!activeChildId && !loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
        <AlertCircle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
        <h2 className="text-base font-bold text-slate-800">No Linked Student Selected</h2>
        <p className="text-sm text-slate-500 mt-1">
          Select a linked child from the header to view internal marks and semester results.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Internal Marks &amp; Results</h1>
          <p className="text-sm text-slate-500">
            {marksData?.subtitle ||
              `Continuous internal assessments and semester results for ${activeChild?.name || 'Student'}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableSemesters.length > 0 && activeTab !== 'PROGRESS_REPORT' && (
            <select
              value={selectedSemester || String(marksData?.selected_semester || '')}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                if (activeTab === 'SEMESTER_RESULTS') {
                  setSelectedResultSem(e.target.value);
                }
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#085447]/20 focus:border-[#085447]"
            >
              {availableSemesters.map((s) => (
                <option key={s} value={String(s)}>
                  Semester {s}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={fetchMarksAndResults}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
        <button
          type="button"
          onClick={() => handleTabChange('INTERNAL')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'INTERNAL'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Internal Assessment</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('SEMESTER_RESULTS')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'SEMESTER_RESULTS'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
          }`}
        >
          <Award className="w-3.5 h-3.5" />
          <span>Semester Results</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('PROGRESS_REPORT')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'PROGRESS_REPORT'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Progress Report</span>
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-rose-700 text-sm">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchMarksAndResults}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {activeTab === 'PROGRESS_REPORT' ? (
        isMbaPg ? (
          <MbaProgressReport
            key={`mba-progress-${activeChildId}`}
            studentId={activeChildId}
          />
        ) : isMcaPg ? (
          <McaProgressReport
            key={`mca-progress-${activeChildId}`}
            studentId={activeChildId}
          />
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
            <StudentProgressReportBoxes
              key={`progress-${activeChildId}`}
              studentId={activeChildId}
              readOnly
            />
          </div>
        )
      ) : loading && !marksData ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
          <p className="text-sm text-slate-500">Loading academic marks...</p>
        </div>
      ) : marksData ? (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Internal Average
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                {marksData.internal_average !== null && marksData.internal_average !== undefined
                  ? `${marksData.internal_average}%`
                  : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {marksData.enrolled_subjects_label}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Academic Standing
              </p>
              <div className="flex items-center gap-2 mt-1">
                {marksData.current_standing === 'Attention' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
                <p className="text-xl font-extrabold text-slate-900">
                  {marksData.current_standing || 'Ongoing'}
                </p>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {marksData.pass_status} · {marksData.standing_note}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Latest SGPA
              </p>
              <p className="text-2xl font-extrabold text-[#085447] mt-1">
                {marksData.latest_sgpa !== null && marksData.latest_sgpa !== undefined
                  ? Number(marksData.latest_sgpa).toFixed(2)
                  : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {marksData.sgpa_published_label}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Active Semester
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                Semester {marksData.selected_semester}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Current batch semester: {marksData.current_semester}
              </p>
            </div>
          </div>

          {activeTab === 'INTERNAL' ? (
            <div className="space-y-5">
              {/* Subject Internal Breakdown + Trend Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Subject Internal Breakdown
                      </h2>
                      <p className="text-xs text-slate-500">{marksData.breakdown_note}</p>
                    </div>
                  </div>

                  {Array.isArray(marksData.subjects) && marksData.subjects.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                            <th className="py-3 px-4">Subject</th>
                            <th className="py-3 px-3 text-right">Theory</th>
                            <th className="py-3 px-3 text-right">Practical</th>
                            <th className="py-3 px-3 text-right">Assign</th>
                            <th className="py-3 px-3 text-right">Test</th>
                            <th className="py-3 px-3 text-right">Total</th>
                            <th className="py-3 px-3 text-center">Grade</th>
                            <th className="py-3 px-4 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {marksData.subjects.map((sub) => (
                            <tr key={sub.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <p className="font-bold text-slate-900">{sub.subject_name}</p>
                                <p className="text-[11px] text-slate-500">{sub.code}</p>
                              </td>
                              <td className="py-3 px-3 text-right font-medium text-slate-700">
                                {fmtNum(sub.theory)}
                              </td>
                              <td className="py-3 px-3 text-right font-medium text-slate-700">
                                {fmtNum(sub.practical)}
                              </td>
                              <td className="py-3 px-3 text-right font-medium text-slate-700">
                                {fmtNum(sub.assignment)}
                              </td>
                              <td className="py-3 px-3 text-right font-medium text-slate-700">
                                {fmtNum(sub.test)}
                              </td>
                              <td className="py-3 px-3 text-right font-bold text-slate-900">
                                {sub.total_display || '—'}
                              </td>
                              <td className="py-3 px-3 text-center font-bold text-[#085447]">
                                {sub.grade || '—'}
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    sub.passed === true
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : sub.passed === false
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {sub.status || 'Ongoing'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-8 text-center text-xs text-slate-500">
                      {marksData.result_remarks || 'No internal marks recorded yet.'}
                    </div>
                  )}
                </div>

                {/* Semester Progress Graph */}
                <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[#085447]" />
                      <h2 className="text-base font-bold text-slate-900">
                        Semester Trend
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Internal percentage progression across reached semesters
                    </p>
                  </div>

                  {Array.isArray(marksData.semester_trend) &&
                  marksData.semester_trend.length > 0 ? (
                    <div className="space-y-3">
                      {marksData.semester_trend.map((pt) => {
                        const pct = Math.min(100, Math.max(0, Number(pt.percentage) || 0));
                        return (
                          <div key={pt.semester_number} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-semibold">
                              <span className="text-slate-700">
                                Semester {pt.semester_number}
                              </span>
                              <span className="text-[#085447] font-bold">{pct}%</span>
                            </div>
                            <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#085447] rounded-full transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-8 text-center text-xs text-slate-500">
                      <TrendingUp className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                      <span>Trend data will appear once semester scores are recorded.</span>
                    </div>
                  )}

                  <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs text-slate-600">
                    <p className="font-bold text-slate-800">{marksData.result_headline}</p>
                    <p className="mt-0.5">{marksData.result_remarks}</p>
                  </div>
                </div>
              </div>

              {/* Reusable Detailed Internal Marks Sheet Component */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
                <InternalMarksDetailSheet
                  key={`internal-sheet-${activeChildId}-${selectedSemester || marksData.selected_semester || '1'}`}
                  studentId={activeChildId}
                  initialYear="ALL"
                  initialSemester={String(
                    selectedSemester || marksData.selected_semester || '1'
                  )}
                  initialSubjectId="ALL"
                  allowSubjectFilter
                  allowAllSemesters={false}
                  title="Detailed Internal Marks & Component Sheet"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Published Semester Summaries */}
              {semesterResults.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-500 uppercase mr-1">
                    Select Result Semester:
                  </span>
                  {semesterResults.map((sr) => {
                    const isActive =
                      String(sr.semester_number) === String(effectiveResultSem);
                    return (
                      <button
                        key={sr.id}
                        type="button"
                        onClick={() => setSelectedResultSem(String(sr.semester_number))}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          isActive
                            ? 'bg-[#085447] border-[#085447] text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Sem {sr.semester_number}
                        {sr.sgpa !== null && sr.sgpa !== undefined
                          ? ` · SGPA ${Number(sr.sgpa).toFixed(2)}`
                          : ''}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Reusable Official Marks Result Sheet Component */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
                {isMbaPg ? (
                  <MbaMarksSheet
                    key={`mba-result-sheet-${activeChildId}-${effectiveResultSem}`}
                    studentId={activeChildId}
                    initialSemester={effectiveResultSem ? String(effectiveResultSem) : 'ALL'}
                    title="PG MBA 4-Semester Marks & MOOC Clearance Sheet"
                  />
                ) : isMcaPg ? (
                  <McaSemesterMemorandum
                    key={`mca-result-sheet-${activeChildId}-${effectiveResultSem}`}
                    studentId={activeChildId}
                    initialSemester={effectiveResultSem || 1}
                  />
                ) : (
                  <MarksResultSheet
                    key={`result-sheet-${activeChildId}-${effectiveResultSem}`}
                    studentId={activeChildId}
                    initialSemester={effectiveResultSem}
                    allowSubjectFilter
                    allowAllSemesters
                    title="Official Semester Marks & Result Sheet"
                  />
                )}
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
