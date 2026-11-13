import { useState, useEffect } from 'react';
import StudentLayout from '../layouts/StudentLayout';

import apiClient from '../api/client';
import { 
  Clock, 
  AlertTriangle, 
  CheckCircle2, 
  BookOpen, 
  Percent
} from 'lucide-react';

export default function StudentDashboard() {
  const [profile, setProfile] = useState(null);
  const [enrollment, setEnrollment] = useState(null);
  const [attendance, setAttendance] = useState(null);
  const [gradeCard, setGradeCard] = useState(null);
  const [availablePapers, setAvailablePapers] = useState([]);
  const [courseRegistrations, setCourseRegistrations] = useState([]);
  const [registrationError, setRegistrationError] = useState('');
  const [registrationBusy, setRegistrationBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function fetchStudentData() {
    try {
      setLoading(true);
      // 1. Fetch Student Profile
      const profRes = await apiClient.get('/students/profiles/me/');
      const prof = profRes.data;
      setProfile(prof);

      // 2. Fetch Active Enrollment
      const enrollRes = await apiClient.get(`/students/enrollments/?student=${prof.id}&status=ENROLLED`);
      const enrollments = enrollRes.data.results || enrollRes.data;

      if (enrollments.length > 0) {
        const activeEnrollment = enrollments[0];
        setEnrollment(activeEnrollment);

        const [attRes, gradesRes] = await Promise.all([
          apiClient.get(`/analytics/attendance/student/${activeEnrollment.id}/`),
          apiClient.get(`/analytics/grades/student/${activeEnrollment.id}/`),
        ]);

        setAttendance(attRes.data);
        setGradeCard(gradesRes.data);
        try {
          const [availableRes, registrationsRes] = await Promise.all([
            apiClient.get('/students/course-registration/available/'),
            apiClient.get('/students/course-registration/'),
          ]);
          setAvailablePapers(Array.isArray(availableRes.data) ? availableRes.data : availableRes.data.results || []);
          setCourseRegistrations(Array.isArray(registrationsRes.data) ? registrationsRes.data : registrationsRes.data.results || []);
        } catch (registrationErr) {
          setRegistrationError(registrationErr.response?.data?.detail || 'Unable to load Course Basket registrations.');
        }
      }
    } catch (err) {
      console.error(err);
      setError('Unable to load student profile or academic records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    Promise.resolve().then(fetchStudentData);
  }, []);

  const changeRegistration = async (paper) => {
    const registration = courseRegistrations.find(
      (item) => Number(item.basket_item_id) === Number(paper.id)
        && item.status === 'REGISTERED'
    );
    setRegistrationBusy(String(paper.id));
    setRegistrationError('');
    try {
      if (registration) {
        await apiClient.delete(`/students/course-registration/${registration.id}/`);
      } else {
        await apiClient.post('/students/course-registration/', {
          student_academic_enrollment: paper.student_academic_enrollment || enrollment.id,
          course_basket_item_id: paper.id,
        });
      }
      const [availableRes, registrationsRes] = await Promise.all([
        apiClient.get('/students/course-registration/available/'),
        apiClient.get('/students/course-registration/'),
      ]);
      setAvailablePapers(Array.isArray(availableRes.data) ? availableRes.data : availableRes.data.results || []);
      setCourseRegistrations(Array.isArray(registrationsRes.data) ? registrationsRes.data : registrationsRes.data.results || []);
    } catch (err) {
      setRegistrationError(err.response?.data?.detail || err.response?.data?.course_basket_item_id?.[0] || err.response?.data?.non_field_errors?.[0] || 'Unable to update course registration.');
    } finally {
      setRegistrationBusy('');
    }
  };
  if (loading) {
    return (
      <StudentLayout>
        <div className="py-20 text-center text-sm text-slate-500">
          Loading student dashboard...
        </div>
      </StudentLayout>
    );
  }

  if (error || !enrollment) {
    return (
      <StudentLayout>
        <div className="p-6 bg-amber-50 border border-amber-200 rounded-2xl text-amber-800 text-sm">
          {error || 'No active enrollment records found for your student profile.'}
        </div>
      </StudentLayout>
    );
  }

  return (
    <StudentLayout>
      <div className="space-y-6">
        {/* Student Overview Header */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{profile.full_name}</h1>
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              Reg No: <span className="font-semibold text-slate-700">{profile.register_number}</span> | Roll No: <span className="font-semibold text-slate-700">{enrollment.roll_number}</span>
            </p>
          </div>
          <div className="px-4 py-2 bg-indigo-50 border border-indigo-100 rounded-xl text-left">
            <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-500">Cohort</div>
            <div className="text-sm font-bold text-indigo-950">{enrollment.class_name}</div>
          </div>
        </div>

        {/* Metric Cards Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Card 1: Attendance Percentage */}
          <div className={`p-6 rounded-2xl border shadow-sm ${
            attendance?.is_shortage 
              ? 'bg-rose-50 border-rose-200 text-rose-950' 
              : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Attendance Rate</span>
              {attendance?.is_shortage ? (
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              )}
            </div>
            <div className="text-3xl font-extrabold mt-3">
              {attendance?.percentage ?? 100}%
            </div>
            <p className="text-xs mt-1 text-slate-500">
              {attendance?.is_shortage 
                ? 'Attendance shortage alert (< 75%). Action required.' 
                : 'Meets minimum attendance requirement.'}
            </p>
          </div>

          {/* Card 2: Sessions Attended */}
          <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Classes Attended</span>
              <Clock className="w-5 h-5 text-indigo-600" />
            </div>
            <div className="text-3xl font-extrabold text-slate-800 mt-3">
              {attendance?.attended_sessions || 0}
              <span className="text-sm font-normal text-slate-400"> / {attendance?.total_sessions || 0}</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Missed {attendance?.absent_sessions || 0} recorded sessions
              {attendance?.late_sessions > 0 && (
                <span className="text-amber-700 font-semibold"> &bull; {attendance.late_sessions} late</span>
              )}
            </p>
          </div>

          {/* Card 3: Overall Assessment Score */}
          <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Internal Average</span>
              <Percent className="w-5 h-5 text-emerald-600" />
            </div>
            <div className="text-3xl font-extrabold text-slate-800 mt-3">
              {gradeCard?.overall_percentage || 0}%
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Across all published term assessments
            </p>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Minor and MDC registration</h3>
              <p className="mt-1 text-xs text-slate-500">Register or withdraw while your cohort’s Course Basket window is open.</p>
            </div>
            <BookOpen className="h-5 w-5 text-teal-700" />
          </div>
          {registrationError && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{registrationError}</p>}
          {availablePapers.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">There are no papers available for registration at this time.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {availablePapers.map((paper) => {
                const registration = courseRegistrations.find(
                  (item) => Number(item.basket_item_id) === Number(paper.id)
                    && item.status === 'REGISTERED'
                );
                const busy = registrationBusy === String(paper.id);
                return (
                  <article key={paper.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div className="min-w-0">
                      <span className="rounded bg-teal-50 px-2 py-1 text-[10px] font-bold text-teal-800">{paper.paper_type}</span>
                      <h4 className="mt-2 truncate text-sm font-bold text-slate-900">{paper.subject_code} · {paper.subject_name}</h4>
                      <p className="mt-1 text-xs text-slate-500">{paper.subject_department} · Semester {paper.semester_number}</p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Registration closes {new Date(paper.registration_end).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => changeRegistration(paper)}
                      className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50 ${registration ? 'border border-rose-200 text-rose-700' : 'bg-teal-700 text-white'}`}
                    >
                      {busy ? 'Saving…' : registration ? 'Withdraw' : paper.status === 'WITHDRAWN' ? 'Withdrawn' : 'Register'}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          {courseRegistrations.filter((registration) => registration.status === 'REGISTERED' && !availablePapers.some((paper) => Number(paper.id) === Number(registration.basket_item_id))).length > 0 && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Previously registered papers</h4>
              <ul className="space-y-2">
                {courseRegistrations.filter((registration) => registration.status === 'REGISTERED' && !availablePapers.some((paper) => Number(paper.id) === Number(registration.basket_item_id))).map((registration) => (
                  <li key={registration.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-slate-800">{registration.paper_type} · {registration.subject_code} · {registration.subject_name}</span>
                    <span className="text-slate-500">Registered</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Assessment Marks Table */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold text-slate-900">Term Assessment Results</h3>
            <span className="text-xs text-slate-400">Published scores only</span>
          </div>

          {!gradeCard || gradeCard.assessments.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No examination marks have been published yet for this term.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-400 uppercase">
                    <th className="pb-3 font-semibold">Subject</th>
                    <th className="pb-3 font-semibold">Assessment Title</th>
                    <th className="pb-3 font-semibold">Obtained Marks</th>
                    <th className="pb-3 font-semibold">Max Marks</th>
                    <th className="pb-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gradeCard.assessments.map((a, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50">
                      <td className="py-3 font-medium text-slate-900">
                        {a.subject_name}
                        <div className="text-xs font-mono text-slate-400">{a.subject_code}</div>
                      </td>
                      <td className="py-3 text-slate-700">{a.assessment_title}</td>
                      <td className="py-3 font-bold text-slate-900">
                        {a.is_absent ? (
                          <span className="text-rose-600">Absent (0)</span>
                        ) : (
                          a.marks_obtained
                        )}
                      </td>
                      <td className="py-3 text-slate-500">{a.max_marks}</td>
                      <td className="py-3">
                        {a.has_passed ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Passed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                            Failed
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </StudentLayout>
  );
}