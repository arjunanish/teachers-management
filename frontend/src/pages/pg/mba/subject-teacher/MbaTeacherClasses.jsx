import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  Star,
  Users,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';

const EVAL_LABELS = {
  STANDARD_100: 'CA 25 + ESA 75',
  MOOC_PASS_ONLY: 'MOOC (Pass Only)',
  INTERNSHIP_100: 'Internship (100)',
  PROJECT_VIVA: 'Project & Viva',
};

const STATUS_PILL_STYLES = {
  SUBMITTED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  DRAFT: 'bg-amber-50 text-amber-800 border-amber-200',
  PENDING: 'bg-slate-100 text-slate-600 border-slate-200',
};

const STATUS_TEXT = {
  SUBMITTED: 'Submitted',
  DRAFT: 'Draft',
  PENDING: 'Pending',
};

/**
 * Isolated PG MBA Subject Teacher "My Classes" dashboard under #085447 theme:
 *   - Top summary KPI strip (Assigned Classes, Enrolled Students, Pending CA/ESA Drafts, Mix Count)
 *   - Year, Semester, and Search filters
 *   - Per-subject cards with student count, CA/ESA status pills, Primary/Mix badge,
 *     and direct actions (Open Marks, Attendance, Assignments, Notes)
 */
export default function MbaTeacherClasses() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [selectedYear, setSelectedYear] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const handleRefresh = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mbaBasketService.getTeacherClasses();
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MBA classes.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadTick]);

  const summary = data?.summary || {
    total_classes: 0,
    total_enrolled_students: 0,
    unique_enrolled_students: 0,
    pending_ca_esa_drafts: 0,
    mix_shared_count: 0,
  };
  const years = useMemo(() => (Array.isArray(data?.years) ? data.years : []), [data]);
  const semesters = useMemo(() => (Array.isArray(data?.semesters) ? data.semesters : []), [data]);
  const classes = useMemo(() => (Array.isArray(data?.classes) ? data.classes : []), [data]);

  const availableSemesters = useMemo(() => {
    const filtered =
      selectedYear === 'ALL'
        ? semesters
        : semesters.filter((s) => String(s.year_number) === String(selectedYear));
    const seen = new Set();
    return filtered.filter((s) => {
      const k = String(s.semester_number);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [semesters, selectedYear]);

  const filteredClasses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classes.filter((cls) => {
      if (selectedYear !== 'ALL' && String(cls.year_number) !== String(selectedYear)) {
        return false;
      }
      if (selectedSemester !== 'ALL' && String(cls.semester_number) !== String(selectedSemester)) {
        return false;
      }
      if (q) {
        const hay = [
          cls.subject_code,
          cls.subject_name,
          cls.batch_name,
          cls.class_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classes, selectedYear, selectedSemester, searchQuery]);

  const navigateWithSubject = (route, cls, extraState = {}) => {
    navigate(route, {
      state: {
        assignmentId: String(cls.assignment_id),
        yearNumber: String(cls.year_number ?? ''),
        semesterNumber: String(cls.semester_number ?? ''),
        subject: {
          ...cls,
          is_mba_pg: true,
        },
        ...extraState,
      },
    });
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-16 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold text-slate-500">Loading PG MBA classes...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto pb-12 text-slate-800">
      {/* Emerald Header Banner */}
      <div className="bg-gradient-to-r from-[#085447] via-[#0c695a] to-[#107b70] rounded-2xl p-5 sm:p-6 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-100 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" />
            PG MBA Faculty Portal · My Classes
          </p>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight mt-0.5">
            My MBA Classes &amp; Marks Readiness
          </h1>
          <p className="text-xs sm:text-sm text-emerald-100/90 mt-1">
            Manage CA (25) / ESA (75), Attendance, Assignments, and Course Notes for your assigned PG MBA subjects.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Top Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            Assigned MBA Classes
          </p>
          <p className="text-2xl font-black text-[#085447] mt-1">
            {summary.total_classes}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Active MBA subjects</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            Enrolled Students
          </p>
          <p className="text-2xl font-black text-slate-900 mt-1">
            {summary.unique_enrolled_students ?? summary.total_enrolled_students}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {summary.total_enrolled_students} total subject seats
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-4 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-amber-800">
            Pending CA / ESA Drafts
          </p>
          <p className="text-2xl font-black text-amber-700 mt-1">
            {summary.pending_ca_esa_drafts}
          </p>
          <p className="text-[11px] text-amber-700/80 mt-0.5">Classes awaiting final submit</p>
        </div>

        <div className="rounded-2xl border border-teal-200/80 bg-teal-50/40 p-4 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#085447]">
            Mix / Shared Classes
          </p>
          <p className="text-2xl font-black text-[#085447] mt-1">
            {summary.mix_shared_count}
          </p>
          <p className="text-[11px] text-teal-800/80 mt-0.5">Co-taught MBA courses</p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <div>
          <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Year
          </label>
          <select
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(e.target.value);
              setSelectedSemester('ALL');
            }}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
          >
            <option value="ALL">All PG Years</option>
            {years.map((y) => (
              <option key={String(y.year_number)} value={String(y.year_number)}>
                {y.label || `Year ${y.year_number}`}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Semester
          </label>
          <select
            value={selectedSemester}
            onChange={(e) => setSelectedSemester(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
          >
            <option value="ALL">All Semesters</option>
            {availableSemesters.map((s) => (
              <option key={String(s.semester_number)} value={String(s.semester_number)}>
                {s.label || `Semester ${s.semester_number}`}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Search Class or Subject
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search subject code, name, or MBA batch..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
            />
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Class Cards */}
      {filteredClasses.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <Layers className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No PG MBA classes match the selected filters</p>
          <p className="text-xs text-slate-500">
            Adjust Year/Semester/Search or ask your PG HOD to allocate an MBA subject.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredClasses.map((cls) => {
            const isMooc = cls.evaluation_type === 'MOOC_PASS_ONLY';
            const caPillCls = STATUS_PILL_STYLES[cls.ca_status] || STATUS_PILL_STYLES.PENDING;
            const esaPillCls = STATUS_PILL_STYLES[cls.esa_status] || STATUS_PILL_STYLES.PENDING;

            return (
              <div
                key={cls.assignment_id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs hover:border-[#085447]/60 transition flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-lg bg-[#085447] text-white text-[11px] font-mono font-bold">
                        {cls.subject_code}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10.5px] font-bold whitespace-nowrap">
                        {EVAL_LABELS[cls.evaluation_type] || cls.evaluation_type}
                      </span>
                    </div>

                    {cls.is_shared ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold whitespace-nowrap ${
                          cls.is_primary
                            ? 'bg-emerald-50 text-[#085447] border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        <Share2 className="w-3 h-3" />
                        {cls.is_primary ? 'Mix · Primary' : 'Mix · Co-Teacher'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50/70 text-[#085447] text-[10.5px] font-bold whitespace-nowrap">
                        <Star className="w-3 h-3" />
                        Primary
                      </span>
                    )}
                  </div>

                  {/* Subject Title & Cohort Meta */}
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug">
                      {cls.subject_name}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {cls.batch_name ? `${cls.batch_name} · ` : ''}
                      Semester {cls.semester_number} · {cls.credits} Credits
                    </p>
                  </div>

                  {/* Enrolled Count + CA/ESA Status Pills */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                      <Users className="w-3.5 h-3.5 text-[#085447]" />
                      {cls.enrolled_count} {cls.enrolled_count === 1 ? 'Student' : 'Students'}
                    </span>

                    {isMooc ? (
                      <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${caPillCls}`}>
                        MOOC: {STATUS_TEXT[cls.ca_status] || 'Pending'} ({cls.ca_entered_count}/{cls.enrolled_count})
                      </span>
                    ) : (
                      <>
                        <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${caPillCls}`}>
                          CA: {STATUS_TEXT[cls.ca_status] || 'Pending'} ({cls.ca_entered_count}/{cls.enrolled_count})
                        </span>
                        <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${esaPillCls}`}>
                          ESA: {STATUS_TEXT[cls.esa_status] || 'Pending'} ({cls.esa_entered_count}/{cls.enrolled_count})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      navigateWithSubject('/subject-teacher/students/internal-marks', cls, {
                        section: 'INTERNAL_MARKS',
                      })
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-[11px] font-bold transition cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                    <span>Open Marks</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => navigateWithSubject('/subject-teacher/attendance', cls)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 text-slate-700 hover:text-[#085447] text-[11px] font-bold transition cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Attendance</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      navigateWithSubject('/subject-teacher/students/assignments', cls, {
                        section: 'ASSIGNMENTS',
                      })
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 text-slate-700 hover:text-[#085447] text-[11px] font-bold transition cursor-pointer"
                  >
                    <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                    <span>Assignments</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      navigateWithSubject('/subject-teacher/students/course-notes', cls, {
                        section: 'NOTES',
                      })
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 text-slate-700 hover:text-[#085447] text-[11px] font-bold transition cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Notes</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
