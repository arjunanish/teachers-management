import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  TrendingUp,
  FileEdit,
  Award,
  FlaskConical,
  BookOpen,
  Layers,
  Loader2,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import MbaTeacherClasses from '../pg/mba/subject-teacher/MbaTeacherClasses';

const HUB_CARDS = [
  
  {
    key: 'INTERNAL_MARKS',
    title: 'CCA MARKS',
    subtitle: 'Manage and view internal assessments, test scores, and progress.',
    icon: TrendingUp,
    to: '/subject-teacher/students/internal-marks',
    iconBg: 'bg-violet-50 text-violet-600 border-violet-100',
    badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    badgeLabel: 'Continuous',
  },
  {
    key: 'UNIVERSITY_PRACTICAL',
    title: 'ESE MARKS',
    subtitle: 'Switch between ESE Theory and ESE Practical marks entry for students.',
    icon: FlaskConical,
    to: '/subject-teacher/students/university-practical',
    iconBg: 'bg-rose-50 text-rose-600 border-rose-100',
    badgeBg: 'bg-rose-50 text-rose-700 border-rose-200',
    badgeLabel: 'ESE Theory & Lab',
  },
  {
    key: 'ASSIGNMENTS',
    title: 'Assignment Management',
    subtitle: 'Create, collect, grade, and review student assignments.',
    icon: FileEdit,
    to: '/subject-teacher/students/assignments',
    iconBg: 'bg-amber-50 text-amber-600 border-amber-100',
    badgeBg: 'bg-amber-50 text-amber-800 border-amber-200',
    badgeType: 'SEM',
  },
  {
    key: 'TERM_RESULTS',
    title: 'Term Exam Results',
    subtitle: 'View and publish end-of-term examination marks.',
    icon: Award,
    to: '/subject-teacher/students/term-results',
    iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    badgeBg: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    badgeLabel: 'Exam',
  },
  {
    key: 'COURSE_NOTES',
    title: 'Course Notes & Materials',
    subtitle: 'Upload and share study resources, notes, and presentations.',
    icon: BookOpen,
    to: '/subject-teacher/students/course-notes',
    iconBg: 'bg-teal-50 text-teal-700 border-teal-100',
    badgeBg: 'bg-slate-100 text-slate-700 border-slate-200',
    badgeLabel: 'Materials',
  },
];

const deduplicateByKey = (list, getKey) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((item) => {
    const k = getKey(item);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export default function SubjectTeacherClasses() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [subjects, setSubjects] = useState([]);
  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [inactiveDetails, setInactiveDetails] = useState([]);

  const [selectedYear, setSelectedYear] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [classViewTab, setClassViewTab] = useState('PG_MBA');

  const hasMbaPg = useMemo(
    () => subjects.some((s) => Boolean(s.is_mba_pg) || isMbaPgContext({ contextData: s })),
    [subjects]
  );
  const hasOtherSubjects = useMemo(
    () => subjects.some((s) => !s.is_mba_pg && !isMbaPgContext({ contextData: s })),
    [subjects]
  );

  const loadOptions = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await subjectTeacherService.getSubjectOptions();
      const yrs = deduplicateByKey(data?.years, (y) => String(y.year_number ?? ''));
      const sems = deduplicateByKey(
        data?.semesters,
        (s) => `${s.year_number ?? ''}-${s.semester_number ?? ''}`
      );
      const subs = deduplicateByKey(data?.subjects, (sub) =>
        String(sub.assignment_id ?? `${sub.subject_code ?? ''}-${sub.class_name ?? ''}`)
      );

      setYears(yrs);
      setSemesters(sems);
      setSubjects(subs);
      setStatusMessage(data?.status_message || '');
      setInactiveDetails(Array.isArray(data?.inactive_details) ? data.inactive_details : []);

      if (subs.length > 0) {
        const first = subs[0];
        const yrVal = String(first.year_number ?? '');
        const semVal = String(first.semester_number ?? '');
        setSelectedYear(yrVal);
        setSelectedSemester(semVal);
        setSelectedAssignmentId(String(first.assignment_id ?? ''));
      } else {
        setSelectedYear('');
        setSelectedSemester('');
        setSelectedAssignmentId('');
      }
    } catch (err) {
      console.error('Failed to load subject options:', err);
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load classes & subjects.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => {
      loadOptions();
    });
  }, [loadOptions]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return semesters;
    return semesters.filter((s) => String(s.year_number) === String(selectedYear));
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((s) => {
      const yrOk = !selectedYear || String(s.year_number) === String(selectedYear);
      const semOk = !selectedSemester || String(s.semester_number) === String(selectedSemester);
      return yrOk && semOk;
    });
  }, [subjects, selectedYear, selectedSemester]);

  const activeSubject = useMemo(
    () =>
      subjects.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) || null,
    [subjects, selectedAssignmentId]
  );

  const handleYearChange = (yr) => {
    setSelectedYear(yr);
    const matchingSems = semesters.filter((s) => String(s.year_number) === String(yr));
    const nextSem = matchingSems[0] ? String(matchingSems[0].semester_number) : '';
    setSelectedSemester(nextSem);

    const matchingSubs = subjects.filter(
      (sub) => String(sub.year_number) === String(yr) && String(sub.semester_number) === nextSem
    );
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const handleSemesterChange = (sem) => {
    setSelectedSemester(sem);
    const matchingSubs = subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !sem || String(sub.semester_number) === String(sem);
      return yrOk && semOk;
    });
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const handleCardNavigate = (card) => {
    if (!activeSubject) return;
    navigate(card.to, {
      state: {
        section: card.key,
        yearNumber: selectedYear,
        semesterNumber: selectedSemester,
        assignmentId: activeSubject.assignment_id,
        subject: activeSubject,
        ...(card.state || {}),
      },
    });
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading My Classes...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-3 max-w-md mx-auto my-8">
        <p className="text-xs font-bold text-rose-700">{error}</p>
        <button
          type="button"
          onClick={loadOptions}
          className="px-4 py-2 rounded-xl bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (hasMbaPg && !hasOtherSubjects) {
    return <MbaTeacherClasses />;
  }

  if (hasMbaPg && hasOtherSubjects && classViewTab !== 'OTHER') {
    return (
      <div className="space-y-4">
        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setClassViewTab('PG_MBA')}
            className="rounded-lg bg-[#085447] px-3 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer"
          >
            PG MBA Classes
          </button>
          <button
            type="button"
            onClick={() => setClassViewTab('OTHER')}
            className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Other / UG Classes
          </button>
        </div>
        <MbaTeacherClasses />
      </div>
    );
  }

  const semBadgeText = activeSubject?.semester_number
    ? `Sem ${activeSubject.semester_number}`
    : selectedSemester
    ? `Sem ${selectedSemester}`
    : '';

  return (
    <div className="space-y-5 text-slate-800">
      {hasMbaPg && hasOtherSubjects && (
        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setClassViewTab('PG_MBA')}
            className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            PG MBA Classes
          </button>
          <button
            type="button"
            onClick={() => setClassViewTab('OTHER')}
            className="rounded-lg bg-[#085447] px-3 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer"
          >
            Other / UG Classes
          </button>
        </div>
      )}
      {/* Header & Cascading Year -> Semester -> Subject Dropdowns */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-900">My Classes Arrangements</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeSubject
                ? `${activeSubject.subject_name} (${activeSubject.subject_code}) · ${activeSubject.class_name}`
                : 'Select Year, Semester, and Subject allocated to you'}
            </p>
          </div>

          {activeSubject && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700 self-start sm:self-auto">
              <Layers className="w-3.5 h-3.5 text-[#085447]" />
              <span>
                Year {activeSubject.year_number} · Sem {activeSubject.semester_number}
              </span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
              Year
            </label>
            <select
              value={selectedYear}
              disabled={years.length === 0}
              onChange={(e) => handleYearChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#085447]"
            >
              <option value="">{years.length === 0 ? 'No Active Years' : 'Select Year'}</option>
              {years.map((y) => (
                <option key={y.year_number} value={String(y.year_number)}>
                  {y.label || `Year ${y.year_number}`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
              Semester
            </label>
            <select
              value={selectedSemester}
              disabled={!selectedYear || availableSemesters.length === 0}
              onChange={(e) => handleSemesterChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#085447]"
            >
              <option value="">
                {availableSemesters.length === 0 ? 'No Active Semesters' : 'Select Semester'}
              </option>
              {availableSemesters.map((sem) => (
                <option key={sem.semester_number} value={String(sem.semester_number)}>
                  {sem.label || `Semester ${sem.semester_number}`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
              Subject
            </label>
            <select
              value={selectedAssignmentId}
              disabled={!selectedSemester || availableSubjects.length === 0}
              onChange={(e) => setSelectedAssignmentId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#085447]"
            >
              <option value="">
                {availableSubjects.length === 0 ? 'No Active Subjects' : 'Select Subject'}
              </option>
              {availableSubjects.map((sub) => (
                <option key={sub.assignment_id} value={String(sub.assignment_id)}>
                  {sub.subject_name} ({sub.subject_code})
                  {sub.is_shared_subject ? (sub.is_primary ? ' · Primary' : ' · Co-Teacher') : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeSubject && activeSubject.is_shared_subject && (
          <div
            className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              activeSubject.is_primary
                ? 'bg-teal-50/70 border-teal-200 text-teal-900'
                : 'bg-amber-50/80 border-amber-200 text-amber-900'
            }`}
          >
            <span className="font-semibold">
              {activeSubject.is_sharing && activeSubject.is_primary
                ? 'Shared Subject (Sharing) · Attendance, Log Book & Marks Entry enabled for your assigned cohort.'
                : activeSubject.is_primary
                ? 'Shared Subject (Mix) · You are the designated Primary faculty (Attendance, Log Book & Marks Entry enabled).'
                : `Shared Subject (Mix) · Co-Teacher Mode — Marks Entry is restricted to Primary faculty${
                    activeSubject.primary_teacher_name ? ` (${activeSubject.primary_teacher_name})` : ''
                  }. Attendance & Log Book remain enabled for your periods.`}
            </span>
          </div>
        )}

        {subjects.length === 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 space-y-1.5">
            <p className="font-bold">
              {statusMessage ||
                'No active subjects are available in Admin-enabled semesters for your account.'}
            </p>
            {inactiveDetails.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-800">
                {inactiveDetails.slice(0, 5).map((item) => (
                  <li key={item.assignment_id}>
                    <span className="font-semibold">
                      {item.subject_code} · {item.subject_name}
                    </span>{' '}
                    ({item.class_name}) — {item.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          inactiveDetails.length > 0 && (
            <p className="text-[11px] text-slate-500">
              Note: {inactiveDetails.length} additional allocated subject(s) belong to semesters currently inactive in Admin Batch &amp; Semester Settings.
            </p>
          )
        )}
      </div>

      {/* Hub Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {(activeSubject && (activeSubject.is_mba_pg || isMbaPgContext({ contextData: activeSubject }))
          ? [
              ...HUB_CARDS,
              {
                key: 'MBA_PROGRESS',
                title: 'MBA Progress Report',
                subtitle: 'Inspect assigned MBA marks, S1–S4 progress, and MOOC gate status for your students.',
                icon: Award,
                to: '/subject-teacher/students/class-list',
                state: { mbaProgressReport: true },
                iconBg: 'bg-teal-50 text-[#085447] border-teal-200',
                badgeBg: 'bg-teal-50 text-[#085447] border-teal-200',
                badgeLabel: 'PG MBA Scheme',
              },
            ]
          : activeSubject && (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
          ? [
              ...HUB_CARDS,
              {
                key: 'MCA_PROGRESS',
                title: 'MCA Result Sheet',
                subtitle: 'View PG MCA Semester Grade Memorandum, SGPA calculation, and MCA-SE pass status.',
                icon: Award,
                to: '/subject-teacher/students/class-list',
                state: { mcaProgressReport: true },
                iconBg: 'bg-teal-50 text-[#085447] border-teal-200',
                badgeBg: 'bg-teal-50 text-[#085447] border-teal-200',
                badgeLabel: 'PG MCA Scheme',
              },
            ]
          : HUB_CARDS
        ).map((card, idx) => {
          const Icon = card.icon;
          const isMbaSubject = Boolean(
            activeSubject && (activeSubject.is_mba_pg || isMbaPgContext({ contextData: activeSubject }))
          );
          const isMcaSubject = Boolean(
            activeSubject && (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
          );
          const isMoocSubject = isMbaSubject && activeSubject?.evaluation_type === 'MOOC_PASS_ONLY';
          const isMcaSkill =
            isMcaSubject &&
            (String(activeSubject?.subject_code || '').toUpperCase().startsWith('MCA-SE') ||
              activeSubject?.evaluation_type === 'MOOC_PASS_ONLY');
          const cardTitle =
            isMbaSubject && card.key === 'INTERNAL_MARKS'
              ? isMoocSubject
                ? 'MBA MOOC Verification'
                : 'MBA CA Marks'
              : isMbaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMoocSubject
                ? 'MBA MOOC Status'
                : 'MBA ESA Marks'
              : isMcaSubject && card.key === 'INTERNAL_MARKS'
              ? isMcaSkill
                ? 'MCA-SE Pass / Fail'
                : 'MCA CA Marks'
              : isMcaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMcaSkill
                ? 'MCA-SE Result Entry'
                : 'MCA ESA Marks'
              : card.title;
          const cardSubtitle =
            isMbaSubject && card.key === 'INTERNAL_MARKS'
              ? isMoocSubject
                ? 'Mark MOOC completion status (Passed / Fail / Pending) without numeric totals.'
                : 'Enter CA marks (Max 25), track Draft/Published status, and view student marks.'
              : isMbaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMoocSubject
                ? 'Mark MOOC completion status (Passed / Fail / Pending) without numeric totals.'
                : 'Enter ESA marks (Max 75) alongside CA (25), auto Total (100), Pass (>=50 & ESA>=38), and View Result Sheet.'
              : isMcaSubject && card.key === 'INTERNAL_MARKS'
              ? isMcaSkill
                ? 'Record Pass/Fail (P/F) for Skill Enhancement / Audit / MOOC (excluded from SGPA).'
                : 'Enter CA marks (Max 50), save Draft or Submit CA marks, and view student subject sheet.'
              : isMcaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMcaSkill
                ? 'Record Pass/Fail (P/F) for Skill Enhancement / Audit / MOOC (excluded from SGPA).'
                : 'Enter ESA marks alongside CA, verify grades & SGPA rules, and open Subject / Semester Result Sheets.'
              : card.subtitle;
          const badgeText =
            isMbaSubject && card.key === 'INTERNAL_MARKS'
              ? isMoocSubject
                ? 'MOOC Pass Only'
                : 'CA (Max 25)'
              : isMbaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMoocSubject
                ? 'MOOC Pass Only'
                : 'ESA (Max 75)'
              : isMcaSubject && card.key === 'INTERNAL_MARKS'
              ? isMcaSkill
                ? 'MCA-SE Pass Only'
                : 'CA (Max 50)'
              : isMcaSubject && card.key === 'UNIVERSITY_PRACTICAL'
              ? isMcaSkill
                ? 'MCA-SE Pass Only'
                : 'ESA Marks'
              : card.badgeType === 'SEM' && semBadgeText
              ? semBadgeText
              : card.badgeLabel || '';
          const isPrimaryHighlight = idx === 0 && Boolean(activeSubject);

          return (
            <div
              key={card.key}
              onClick={() => activeSubject && handleCardNavigate(card)}
              className={`bg-white rounded-2xl p-5 flex flex-col justify-between min-h-[188px] transition ${
                isPrimaryHighlight
                  ? 'border-2 border-[#085447]/70 shadow-sm'
                  : 'border border-slate-200/85 shadow-2xs hover:border-slate-300 hover:shadow-xs'
              } ${activeSubject ? 'cursor-pointer' : 'opacity-60'}`}
            >
              <div className="space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${card.iconBg}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>

                  {badgeText && (
                    <span
                      className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${card.badgeBg}`}
                    >
                      {badgeText}
                    </span>
                  )}
                </div>

                <div>
                  <h2 className="text-[15px] font-bold text-slate-900 leading-snug">
                    {cardTitle}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {cardSubtitle}
                  </p>
                </div>
              </div>

              <div className="pt-4">
                <button
                  type="button"
                  disabled={!activeSubject}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCardNavigate(card);
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-50 cursor-pointer"
                >
                  View Details
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}