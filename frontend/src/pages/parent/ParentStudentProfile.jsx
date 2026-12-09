import React, { useState, useEffect, useCallback } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  Download,
  Mail,
  Phone,
  MessageSquare,
  CheckCircle2,
  Clock,
  BookOpen,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

export default function ParentStudentProfile() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [profile, setProfile] = useState(null);
  const [selectedSem, setSelectedSem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchStudentProfile = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setProfile(null);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;

      const data = await parentService.getStudentProfile(params);
      setProfile(data || null);

      const semesters = Array.isArray(data?.semesters_history)
        ? data.semesters_history
        : Array.isArray(data?.semesters)
        ? data.semesters
        : [];
      if (semesters.length > 0) {
        const currentSemObj =
          semesters.find((s) => s.status === 'ONGOING' || s.is_current) ||
          semesters[semesters.length - 1];
        setSelectedSem(currentSemObj.sem ?? currentSemObj.semester_number ?? null);
      } else {
        setSelectedSem(data?.current_semester_number ?? null);
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load student profile.'
      );
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear]);

  useEffect(() => {
    fetchStudentProfile();
  }, [fetchStudentProfile]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading student profile...</span>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">
          {error || 'No student profile data available.'}
        </p>
        <button
          type="button"
          onClick={fetchStudentProfile}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const fullName = profile.full_name || '';
  const initials = fullName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0].toUpperCase())
    .join('');

  const semestersHistory = Array.isArray(profile.semesters_history)
    ? profile.semesters_history
    : Array.isArray(profile.semesters)
    ? profile.semesters
    : [];

  const activeSemRecord =
    semestersHistory.find(
      (s) => (s.sem ?? s.semester_number) === selectedSem
    ) || semestersHistory[semestersHistory.length - 1] || null;

  const subjectsList = Array.isArray(activeSemRecord?.subjects)
    ? activeSemRecord.subjects
    : [];

  const classTeacher = profile.class_teacher || {};
  const contacts = profile.contacts || {};
  const primaryContact = contacts.primary || {};
  const secondaryContact = contacts.secondary || {};
  const emergencyContact = contacts.emergency || {};

  return (
    <div className="space-y-5 pb-10">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            STUDENT PROFILE
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            {fullName ? `A complete view of ${fullName}` : 'Student Profile'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Academic information, studied semesters, family contacts, and class teacher details.
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#085447]" />
          <span>Download profile</span>
        </button>
      </div>

      {/* Student Identity Summary Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-center gap-4 sm:gap-5">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#E6F2EF] border-2 border-emerald-200/80 flex items-center justify-center text-[#085447] font-extrabold text-2xl shrink-0">
            {initials || 'ST'}
          </div>

          <div className="space-y-1.5">
            {fullName && (
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                {fullName}
              </h2>
            )}
            {profile.programme_name && (
              <p className="text-xs sm:text-sm text-slate-500 font-medium">
                {profile.programme_name}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {profile.batch_label && (
                <span className="px-2.5 py-0.5 rounded-md bg-[#EAF6F2] text-[#085447] text-[11px] font-bold">
                  {profile.batch_label}
                </span>
              )}
              {profile.status && (
                <span className="px-2.5 py-0.5 rounded-md bg-[#EAF6F2] text-[#085447] text-[11px] font-bold">
                  {profile.status}
                </span>
              )}
              {profile.roll_number && (
                <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">
                  Roll No: {profile.roll_number}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
              {profile.email && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  {profile.email}
                </span>
              )}
              {profile.phone && (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  {profile.phone}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="lg:border-l lg:border-slate-100 lg:pl-7 space-y-3 shrink-0">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              REGISTER NUMBER
            </p>
            <p className="text-sm font-extrabold font-mono text-slate-900 mt-0.5">
              {profile.register_number || '—'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              ADMISSION NUMBER
            </p>
            <p className="text-sm font-extrabold font-mono text-slate-900 mt-0.5">
              {profile.admission_number || '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Academic Details & Class Teacher */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5">
          <h3 className="text-base font-bold text-slate-900">Academic details</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-5 gap-x-8 text-xs sm:text-sm">
            <div>
              <p className="text-xs text-slate-400">Department</p>
              <p className="font-bold text-slate-900 mt-1">{profile.department_name || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Programme</p>
              <p className="font-bold text-slate-900 mt-1">
                {profile.programme_duration || profile.programme_name || '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Current semester</p>
              <p className="font-bold text-[#085447] mt-1">
                {profile.current_semester_label ||
                  (profile.current_semester_number
                    ? `Semester ${profile.current_semester_number}`
                    : '—')}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Class / section</p>
              <p className="font-bold text-slate-900 mt-1">{profile.class_section || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Academic year</p>
              <p className="font-bold text-slate-900 mt-1">{profile.academic_year || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Date of admission</p>
              <p className="font-bold text-slate-900 mt-1">{profile.date_of_admission || '—'}</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <h3 className="text-base font-bold text-slate-900">Your class teacher</h3>

            <div className="rounded-xl bg-[#EAF6F2] border border-emerald-200/70 p-3.5">
              <p className="text-sm font-extrabold text-slate-900">
                {classTeacher.name || '—'}
              </p>
              {classTeacher.department_name && (
                <p className="text-xs font-medium text-[#085447] mt-0.5">
                  {classTeacher.department_name}
                </p>
              )}
            </div>

            <div>
              <p className="text-xs text-slate-400">Email</p>
              <p className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5 break-all">
                {classTeacher.email || '—'}
              </p>
            </div>

            <div className="flex items-end justify-between gap-3 pt-1">
              <div>
                <p className="text-xs text-slate-400">Contact number</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
                  {classTeacher.phone || '—'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => navigate('/parent/communication')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer shrink-0 transition"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Message teacher</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Semesters Reached & Subjects Studied */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Semesters &amp; subjects studied
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Reached semesters and enrolled subjects from academic records
            </p>
          </div>

          {semestersHistory.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {semestersHistory.map((item) => {
                const semNum = item.sem ?? item.semester_number;
                const isSelected = semNum === (activeSemRecord?.sem ?? activeSemRecord?.semester_number);
                const isOngoing = item.status === 'ONGOING' || item.is_current;
                return (
                  <button
                    key={semNum}
                    type="button"
                    onClick={() => setSelectedSem(semNum)}
                    className={`w-16 h-14 rounded-xl border flex flex-col items-center justify-center transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#085447] border-[#085447] text-white shadow-xs'
                        : 'bg-[#F4F7F6] border-slate-200 text-slate-800 hover:border-[#085447]'
                    }`}
                  >
                    <span className="text-xs font-extrabold">Sem {semNum}</span>
                    <span
                      className={`text-[9.5px] font-semibold mt-0.5 ${
                        isSelected
                          ? 'text-emerald-200'
                          : isOngoing
                          ? 'text-[#085447]'
                          : 'text-slate-400'
                      }`}
                    >
                      {isOngoing
                        ? 'Current'
                        : item.sgpa
                        ? `SGPA ${item.sgpa}`
                        : 'Recorded'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {activeSemRecord ? (
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[#085447]" />
                Semester {activeSemRecord.sem ?? activeSemRecord.semester_number} Courses (
                {subjectsList.length})
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  activeSemRecord.status === 'ONGOING' || activeSemRecord.is_current
                    ? 'bg-[#EAF6F2] text-[#085447]'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {activeSemRecord.status === 'ONGOING' || activeSemRecord.is_current ? (
                  <>
                    <Clock className="w-3 h-3" /> Current Semester
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3 text-[#085447]" />{' '}
                    {activeSemRecord.sgpa
                      ? `Completed · SGPA ${activeSemRecord.sgpa}`
                      : 'Completed'}
                  </>
                )}
              </span>
            </div>

            {subjectsList.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {subjectsList.map((sub, idx) => (
                  <div
                    key={sub.id || sub.code || idx}
                    className="p-3.5 rounded-xl bg-[#F8FAF9] border border-slate-200/80 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      {sub.code && (
                        <p className="text-[11px] font-mono font-bold text-[#085447]">
                          {sub.code}
                        </p>
                      )}
                      <p className="text-xs font-bold text-slate-900 mt-0.5">{sub.name}</p>
                    </div>
                    {sub.type && (
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-600 shrink-0">
                        {sub.type}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                No subjects recorded for this semester yet.
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-400 pt-2 border-t border-slate-100">
            No semester history available yet.
          </p>
        )}
      </div>

      {/* Parent & Emergency Contacts */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5">
        <h3 className="text-base font-bold text-slate-900">Parent &amp; emergency contacts</h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 divide-y md:divide-y-0 md:divide-x divide-slate-100">
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Primary guardian</p>
            <p className="text-sm sm:text-base font-extrabold text-slate-900 pt-0.5">
              {primaryContact.name || '—'}
            </p>
            <p className="text-xs font-medium text-slate-600">
              {[primaryContact.relation, primaryContact.phone].filter(Boolean).join(' · ') || '—'}
            </p>
            <p className="text-xs text-slate-400">{primaryContact.email || '—'}</p>
          </div>

          <div className="pt-4 md:pt-0 md:pl-6 space-y-1">
            <p className="text-xs text-slate-400">Secondary guardian</p>
            <p className="text-sm sm:text-base font-extrabold text-slate-900 pt-0.5">
              {secondaryContact.name || '—'}
            </p>
            <p className="text-xs font-medium text-slate-600">
              {[secondaryContact.relation, secondaryContact.phone].filter(Boolean).join(' · ') ||
                '—'}
            </p>
            <p className="text-xs text-slate-400">{secondaryContact.email || '—'}</p>
          </div>

          <div className="pt-4 md:pt-0 md:pl-6 space-y-1">
            <p className="text-xs text-slate-400">Emergency contact</p>
            <p className="text-sm sm:text-base font-extrabold text-slate-900 pt-0.5">
              {emergencyContact.name || '—'}
            </p>
            <p className="text-xs font-medium text-slate-600">
              {emergencyContact.phone || '—'}
            </p>
            <p className="text-xs text-slate-400">
              {emergencyContact.location || emergencyContact.address || '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Bottom Help Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 text-xs text-slate-400">
        <span>Need to update student information? Contact the college administration office.</span>
        <button
          type="button"
          onClick={() => navigate('/parent/attendance')}
          className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 self-start sm:self-auto cursor-pointer"
        >
          Attendance & Leave
        </button>
      </div>
    </div>
  );
}