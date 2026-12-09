import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  Download,
  RefreshCw,
  AlertTriangle,
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  X,
  User,
  Clock,
  Award,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

export default function ParentCourseSubjects() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [courseData, setCourseData] = useState(null);
  const [selectedSemester, setSelectedSemester] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('CODE'); // 'CODE' | 'NAME' | 'CREDITS_DESC'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeSyllabusSubject, setActiveSyllabusSubject] = useState(null);

  useEffect(() => {
    setSelectedSemester('');
    setTypeFilter('ALL');
    setActiveSyllabusSubject(null);
    setCourseData(null);
  }, [activeChildId]);

  const fetchCourseSubjects = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setCourseData(null);
      return;
    }
    try {
      setLoading(true);
      setError('');

      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;
      if (selectedSemester) params.semester = selectedSemester;

      const data = await parentService.getCourseSubjects(params);
      setCourseData(data || null);

      const availableSems = Array.isArray(data?.available_semesters)
        ? data.available_semesters.map(String)
        : [];
      const resolvedSem =
        data?.selected_semester ??
        data?.current_semester ??
        (availableSems.length > 0 ? availableSems[availableSems.length - 1] : '');

      if (resolvedSem !== '' && resolvedSem !== null && resolvedSem !== undefined) {
        setSelectedSemester(String(resolvedSem));
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load course subjects.'
      );
      setCourseData(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear, selectedSemester]);

  useEffect(() => {
    fetchCourseSubjects();
  }, [fetchCourseSubjects]);

  const semesterOptions = useMemo(() => {
    if (
      Array.isArray(courseData?.available_semesters) &&
      courseData.available_semesters.length > 0
    ) {
      return [...courseData.available_semesters]
        .map(String)
        .sort((a, b) => Number(a) - Number(b));
    }
    return [];
  }, [courseData]);

  const subjects = useMemo(() => {
    const rawList = Array.isArray(courseData?.subjects)
      ? courseData.subjects
      : Array.isArray(courseData?.courses)
      ? courseData.courses
      : [];

    const filtered =
      typeFilter === 'ALL'
        ? rawList
        : rawList.filter(
            (s) =>
              String(s.course_type || s.type || s.category || '').toUpperCase() ===
              typeFilter.toUpperCase()
          );

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'CREDITS_DESC') {
        return (Number(b.credits) || 0) - (Number(a.credits) || 0);
      }
      if (sortBy === 'NAME') {
        return String(a.subject_name || a.name || '').localeCompare(
          String(b.subject_name || b.name || '')
        );
      }
      return String(a.subject_code || a.code || '').localeCompare(
        String(b.subject_code || b.code || '')
      );
    });
    return sorted;
  }, [courseData, typeFilter, sortBy]);

  const typeOptions = useMemo(() => {
    const list = Array.isArray(courseData?.subjects)
      ? courseData.subjects
      : Array.isArray(courseData?.courses)
      ? courseData.courses
      : [];
    const distinct = Array.from(
      new Set(
        list
          .map((s) => String(s.course_type || s.type || s.category || '').trim())
          .filter(Boolean)
      )
    );
    return ['ALL', ...distinct];
  }, [courseData]);

  const totalCredits = useMemo(() => {
    if (typeFilter === 'ALL' && courseData?.total_credits != null) {
      return courseData.total_credits;
    }
    return subjects.reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
  }, [courseData, subjects, typeFilter]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading course subjects...</span>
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
          onClick={fetchCourseSubjects}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const studentFirstName = courseData?.student_first_name || courseData?.student_name || '';
  const batchPill =
    courseData?.batch_label ||
    (selectedSemester ? `Semester ${selectedSemester}` : '');
  const summaryBanner = courseData?.summary_banner || {};

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            LEARNING JOURNEY
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            Course &amp; subjects
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {courseData?.subtitle ||
              (studentFirstName
                ? `Explore ${studentFirstName}'s semester curriculum, faculty, credits, and syllabus.`
                : 'Explore semester curriculum, faculty, credits, and syllabus.')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#085447]" />
          <span>Download syllabus</span>
        </button>
      </div>

      {/* Filter & Sort Strip: Batch/Semester Pill + Subject Count & Credits + Semester Sort & Type Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {batchPill && (
            <span className="px-3 py-1.5 rounded-lg bg-[#EAF6F2] text-[#085447] font-bold">
              {batchPill}
            </span>
          )}
          <span className="font-semibold text-slate-600">
            {String(subjects.length).padStart(2, '0')} subjects
          </span>
          <span className="font-semibold text-slate-600">
            {totalCredits} total credits
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {semesterOptions.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs">
              <span className="text-slate-400">Semester:</span>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                aria-label="Sort or select semester"
                className="bg-transparent font-extrabold text-[#085447] outline-none cursor-pointer"
              >
                {semesterOptions.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </div>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort subjects"
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs outline-none cursor-pointer"
          >
            <option value="CODE">Sort: Code</option>
            <option value="NAME">Sort: Title</option>
            <option value="CREDITS_DESC">Sort: Credits</option>
          </select>

          {typeOptions.length > 1 && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by subject type"
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs outline-none cursor-pointer"
            >
              {typeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'ALL' ? 'All subjects' : opt}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Subjects 3-Column Card Grid */}
      {subjects.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center space-y-2">
          <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No subjects found</p>
          <p className="text-xs text-slate-400">
            No enrolled subjects are available for the selected semester or filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {subjects.map((sub, idx) => {
            const code = sub.subject_code || sub.code || '';
            const courseType = sub.course_type || sub.type || sub.category || '';
            const name = sub.subject_name || sub.name || '';
            const description = sub.description || sub.summary || '';
            const facultyName = sub.faculty_name || sub.faculty || '';
            const credits = sub.credits ?? '';
            const hoursPerWeek = sub.hours_per_week ?? sub.weekly_hours ?? '';

            return (
              <div
                key={sub.id || code || idx}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between gap-5 hover:border-emerald-300/80 transition"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    {code ? (
                      <span className="px-2.5 py-0.5 rounded-md bg-[#EAF6F2] text-[#085447] text-[10.5px] font-extrabold tracking-wide">
                        {code}
                      </span>
                    ) : (
                      <span />
                    )}
                    {courseType && (
                      <span className="text-[11px] font-medium text-slate-400">
                        {courseType}
                      </span>
                    )}
                  </div>

                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">{name}</h2>
                    {description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                        {description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <div>
                    <p className="text-[10.5px] text-slate-400">Faculty</p>
                    <p className="text-xs font-bold text-slate-800 mt-0.5">
                      {facultyName || '—'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs pt-1">
                    <span className="text-slate-500 font-medium">
                      {[
                        credits !== '' ? `${credits} credits` : null,
                        hoursPerWeek !== '' ? `${hoursPerWeek} hours / week` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </span>

                    <button
                      type="button"
                      onClick={() => setActiveSyllabusSubject(sub)}
                      className="inline-flex items-center gap-1 font-bold text-[#085447] hover:underline cursor-pointer shrink-0"
                    >
                      <span>Syllabus</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Summary Banner */}
      {(summaryBanner.title ||
        summaryBanner.description ||
        courseData?.teaching_period ||
        courseData?.class_teacher_name) && (
        <div className="rounded-2xl bg-[#EAF6F2] border border-emerald-200/70 p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            {summaryBanner.title && (
              <h3 className="text-base font-extrabold text-slate-900">
                {summaryBanner.title}
              </h3>
            )}
            {summaryBanner.description && (
              <p className="text-xs sm:text-sm text-slate-600">{summaryBanner.description}</p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-8 text-xs">
              {courseData?.teaching_period && (
                <div>
                  <p className="text-slate-400 text-[11px]">Teaching period</p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    {courseData.teaching_period}
                  </p>
                </div>
              )}

              {courseData?.class_teacher_name && (
                <div>
                  <p className="text-slate-400 text-[11px]">Class teacher</p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    {courseData.class_teacher_name}
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/parent/timetable')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-emerald-200/80 text-xs font-bold text-slate-800 self-start sm:self-auto cursor-pointer"
            >
              <span>View timetable</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Syllabus Detail Modal */}
      {activeSyllabusSubject && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
                  {[
                    activeSyllabusSubject.subject_code || activeSyllabusSubject.code,
                    activeSyllabusSubject.course_type || activeSyllabusSubject.type,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <h3 className="text-base font-extrabold text-slate-900 mt-0.5">
                  {activeSyllabusSubject.subject_name || activeSyllabusSubject.name}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setActiveSyllabusSubject(null)}
                aria-label="Close syllabus"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-[#F8FAF9] border border-slate-200/70">
                  <span className="text-[10px] text-slate-400 flex items-center gap-1">
                    <User className="w-3 h-3" /> Faculty
                  </span>
                  <p className="font-bold text-slate-900 mt-1 truncate">
                    {activeSyllabusSubject.faculty_name || activeSyllabusSubject.faculty || '—'}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-[#F8FAF9] border border-slate-200/70">
                  <span className="text-[10px] text-slate-400 flex items-center gap-1">
                    <Award className="w-3 h-3" /> Credits
                  </span>
                  <p className="font-bold text-slate-900 mt-1">
                    {activeSyllabusSubject.credits ?? '—'}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-[#F8FAF9] border border-slate-200/70">
                  <span className="text-[10px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Weekly Hours
                  </span>
                  <p className="font-bold text-slate-900 mt-1">
                    {activeSyllabusSubject.hours_per_week ??
                      activeSyllabusSubject.weekly_hours ??
                      '—'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-800">Syllabus / Modules</h4>
                {Array.isArray(activeSyllabusSubject.syllabus_units) &&
                activeSyllabusSubject.syllabus_units.length > 0 ? (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {activeSyllabusSubject.syllabus_units.map((unit, uIdx) => (
                      <div
                        key={unit.id || uIdx}
                        className="p-3 rounded-xl bg-[#F8FAF9] border border-slate-200/70"
                      >
                        <p className="font-bold text-slate-900">
                          {unit.title || unit.name || `Unit ${uIdx + 1}`}
                        </p>
                        {unit.topics && (
                          <p className="text-slate-500 mt-0.5 leading-relaxed">
                            {unit.topics}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 leading-relaxed">
                    {activeSyllabusSubject.syllabus_summary ||
                      activeSyllabusSubject.description ||
                      'Syllabus details will appear here once configured in the curriculum.'}
                  </p>
                )}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setActiveSyllabusSubject(null)}
                  className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white font-bold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}