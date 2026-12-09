import React, { useState, useEffect } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import studentService from '../../api/studentService';
import StudentProgressReportBoxes from '../../components/progress/StudentProgressReportBoxes';

/**
 * Student Portal Progress Report view.
 * Renders reached semesters and internal marks in timetable-style square boxes.
 */
export default function StudentProgressReport() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchReport = async () => {
      try {
        setLoading(true);
        setError('');
        const data = await studentService.getProgressReport();
        if (!isMounted) return;
        setReport(data);
      } catch (err) {
        if (!isMounted) return;
        setError(
          err?.response?.data?.detail || 'Unable to load progress report.'
        );
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchReport();
    return () => {
      isMounted = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-2.5 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Generating square-box progress report...</p>
      </div>
    );
  }

  return (
    <div className="max-w-[1450px] mx-auto px-3 sm:px-5 py-4 space-y-4 text-slate-800">
      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {report && <StudentProgressReportBoxes report={report} readOnly />}
    </div>
  );
}
