import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Download,
  FileText,
  RefreshCw,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

const REPORT_CARDS = [
  {
    key: 'attendance',
    title: 'Attendance report',
    description:
      'Daily and subject-wise attendance, monthly summary, and leave record.',
  },
  {
    key: 'internal_marks',
    title: 'Internal marks',
    description:
      'Theory, practical, assignments, tests, and seminar marks.',
  },
  {
    key: 'semester_results',
    title: 'Semester results',
    description:
      'Official subject grades, credits, and semester grade point average.',
  },
  {
    key: 'progress_report',
    title: 'Academic progress report',
    description:
      'A complete overview of attendance, performance, and teacher feedback.',
  },
  {
    key: 'timetable',
    title: 'Weekly timetable',
    description:
      'The current weekly class schedule with faculty and room information.',
  },
  {
    key: 'fee_statement',
    title: 'Fee statement',
    description:
      'Payment history, receipts, and outstanding college fee details.',
  },
];

export default function ParentReportsDownloads() {
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [reportsMeta, setReportsMeta] = useState(null);
  const [selectedStudentId, setSelectedStudentId] = useState(activeChildId || '');
  const [selectedYear, setSelectedYear] = useState(academicYear || '');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [downloadingKey, setDownloadingKey] = useState(null);
  const [downloadError, setDownloadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (activeChildId) setSelectedStudentId(activeChildId);
  }, [activeChildId]);

  useEffect(() => {
    if (academicYear) setSelectedYear(academicYear);
  }, [academicYear]);

  const fetchReportsMeta = useCallback(async () => {
    if (!selectedStudentId) {
      setLoading(false);
      setReportsMeta(null);
      return;
    }
    try {
      setLoading(true);
      setError('');

      const params = { student_id: selectedStudentId };
      if (selectedYear) params.academic_year = selectedYear;
      if (selectedSemester) params.semester = selectedSemester;

      const data = await parentService.getReportsMeta(params);
      setReportsMeta(data || null);

      const sems = Array.isArray(data?.available_semesters)
        ? data.available_semesters.map(String)
        : [];
      const resolvedSem =
        data?.selected_semester ??
        data?.current_semester ??
        (sems.length > 0 ? sems[sems.length - 1] : '');
      if (resolvedSem && !selectedSemester) {
        setSelectedSemester(String(resolvedSem));
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load reports metadata.'
      );
      setReportsMeta(null);
    } finally {
      setLoading(false);
    }
  }, [selectedStudentId, selectedYear, selectedSemester]);

  useEffect(() => {
    fetchReportsMeta();
  }, [fetchReportsMeta]);

  const linkedStudents = useMemo(
    () => (Array.isArray(reportsMeta?.students) ? reportsMeta.students : []),
    [reportsMeta]
  );

  const availableYears = useMemo(
    () =>
      Array.isArray(reportsMeta?.available_years) ? reportsMeta.available_years.map(String) : [],
    [reportsMeta]
  );

  const availableSemesters = useMemo(
    () =>
      Array.isArray(reportsMeta?.available_semesters)
        ? reportsMeta.available_semesters.map(String)
        : [],
    [reportsMeta]
  );

  const recentDownloads = useMemo(
    () =>
      Array.isArray(reportsMeta?.recent_downloads) ? reportsMeta.recent_downloads : [],
    [reportsMeta]
  );

  const handleDownloadSingle = async (reportKey) => {
    try {
      setDownloadingKey(reportKey);
      setDownloadError('');
      const blob = await parentService.downloadReport({
        report_type: reportKey,
        student_id: selectedStudentId || undefined,
        academic_year: selectedYear || undefined,
        semester: selectedSemester || undefined,
      });

      if (blob instanceof Blob) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${reportKey}-sem-${selectedSemester || 'current'}.pdf`;
        link.click();
        URL.revokeObjectURL(url);
      }
      await fetchReportsMeta();
    } catch (err) {
      setDownloadError(
        err?.response?.data?.detail || err?.message || 'Unable to download report.'
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadAll = async () => {
    for (const item of REPORT_CARDS) {
      await handleDownloadSingle(item.key);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading available reports...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">{error}</p>
        <button
          type="button"
          onClick={fetchReportsMeta}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      {downloadError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          {downloadError}
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            DOCUMENTS &amp; RECORDS
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            Reports &amp; downloads
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Your child&apos;s academic records, ready whenever you need them.
          </p>
        </div>

        <button
          type="button"
          disabled={Boolean(downloadingKey)}
          onClick={handleDownloadAll}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#085447] hover:bg-[#064238] disabled:opacity-50 text-white text-xs font-bold cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download all</span>
        </button>
      </div>

      {/* Filter Bar: Student | Academic Year | Semester */}
      <div className="bg-white rounded-2xl border border-slate-200/80 px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-6">
          {linkedStudents.length > 0 && (
            <div>
              <p className="text-[10.5px] text-slate-400">Student</p>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="font-bold text-slate-900 bg-transparent outline-none cursor-pointer mt-0.5"
              >
                {linkedStudents.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {availableYears.length > 0 && (
            <div>
              <p className="text-[10.5px] text-slate-400">Academic year</p>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="font-bold text-slate-900 bg-transparent outline-none cursor-pointer mt-0.5"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          )}

          {availableSemesters.length > 0 && (
            <div>
              <p className="text-[10.5px] text-slate-400">Semester</p>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                className="font-bold text-slate-900 bg-transparent outline-none cursor-pointer mt-0.5"
              >
                {availableSemesters.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <span className="text-[11px] text-slate-400">
          All documents are exported as PDF
        </span>
      </div>

      {/* 6 Report Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {REPORT_CARDS.map((card, index) => {
          const isPrimary = index === 0;
          const isBusy = downloadingKey === card.key;
          const metaInfo = reportsMeta?.card_meta?.[card.key] || {};

          return (
            <div
              key={card.key}
              className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between gap-5"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="w-9 h-9 rounded-xl bg-[#EAF6F2] text-[#085447] flex items-center justify-center">
                    <FileText className="w-4 h-4" />
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[#F4F7F6] text-[10px] font-bold text-slate-500">
                    PDF
                  </span>
                </div>

                <div>
                  <h2 className="text-base font-extrabold text-slate-900">{card.title}</h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {card.description}
                  </p>
                </div>

                {metaInfo.subtitle && (
                  <p className="text-[11px] text-slate-400">{metaInfo.subtitle}</p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleDownloadSingle(card.key)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition ${
                    isPrimary
                      ? 'bg-[#085447] hover:bg-[#064238] text-white'
                      : 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-200'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isBusy ? 'Downloading...' : 'Download PDF'}</span>
                </button>

                {metaInfo.updated_label && (
                  <span className="text-[11px] text-slate-400">{metaInfo.updated_label}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Recent Downloads Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900">Recent downloads</h2>

        {recentDownloads.length === 0 ? (
          <p className="text-xs text-slate-400">No recent report downloads recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">Document</th>
                  <th className="py-2 px-3">Downloaded on</th>
                  <th className="py-2 px-3">Size</th>
                  <th className="py-2 pl-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {recentDownloads.map((item, idx) => (
                  <tr key={item.id || idx}>
                    <td className="py-3 pr-3 font-bold text-slate-900">
                      {item.document_name || item.title}
                    </td>
                    <td className="py-3 px-3 text-slate-500">
                      {item.downloaded_on_label || item.downloaded_at}
                    </td>
                    <td className="py-3 px-3 text-slate-500">{item.size_label || '—'}</td>
                    <td className="py-3 pl-3 text-right">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#EAF6F2] text-[#085447] text-[11px] font-bold">
                        {item.status || 'Completed'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}