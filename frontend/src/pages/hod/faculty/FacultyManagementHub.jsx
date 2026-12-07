import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User,
  BarChart2,
  BookOpen,
  ArrowUpRight,
  RefreshCw,
  AlertCircle,
  Calendar,
  GraduationCap,
  UserPlus,
  CheckCircle2,
  BookOpenCheck,
  Repeat,
  ExternalLink,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream } from '../../../context/HodStreamContext';
import AddFacultyModal from '../../../components/hod/AddFacultyModal';

export default function FacultyManagementHub() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { classTeacherDisabled: streamCtDisabled, isSecondLanguageDept } = useHodStream();
  const classTeacherDisabled = Boolean(
    user?.class_teacher_disabled ||
      user?.is_second_language_department ||
      streamCtDisabled ||
      isSecondLanguageDept
  );
  const [faculty, setFaculty] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classTeachers, setClassTeachers] = useState([]);
  const [substitutions, setSubstitutions] = useState([]);
  const [logBookEntries, setLogBookEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');

  const loadHubData = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const [fData, aData, cData, ctData, subData, logData] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getFacultyAssignments().catch(() => []),
        hodService.getClasses().catch(() => []),
        hodService.getClassTeacherAssignments?.().catch(() => []) || Promise.resolve([]),
        hodService.getSubstitutions?.().catch(() => []) || Promise.resolve([]),
        hodService.getFacultyLogBook?.().catch(() => []) || Promise.resolve([]),
      ]);

      setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
      setAssignments(Array.isArray(aData) ? aData : aData?.results || []);
      setClasses(Array.isArray(cData) ? cData : cData?.results || []);
      setClassTeachers(Array.isArray(ctData) ? ctData : ctData?.results || []);
      setSubstitutions(Array.isArray(subData) ? subData : subData?.results || []);
      setLogBookEntries(Array.isArray(logData) ? logData : logData?.results || []);
    } catch (err) {
      console.error('Failed to load hub data:', err);
      setFetchError('Unable to load departmental faculty records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHubData();
  }, []);

  const hubCards = [
    {
      key: 'profiles',
      title: 'Teachers Profiles',
      subtitle: 'Employee records, qualifications, and contact details.',
      badge: `${faculty.length} Faculty`,
      icon: User,
      path: '/hod/faculty/profiles',
    },
    {
      key: 'workload',
      title: 'Workload Management',
      subtitle: 'Weekly, monthly, and assigned teaching hours.',
      badge: `${assignments.length} Courses`,
      icon: BarChart2,
      path: '/hod/faculty/workload',
    },
    {
      key: 'mapping',
      title: 'Faculty Mapping',
      subtitle: 'Map semester subjects and mixed teaching roles.',
      badge: `${classes.length} Classes`,
      icon: BookOpen,
      path: '/hod/faculty/subject-allocation',
    },
    {
      key: 'class-teacher',
      title: 'Class Teacher Assignment',
      subtitle: classTeacherDisabled
        ? 'Disabled for Second Language departments.'
        : 'Assign batch mentors and class advisors.',
      badge: classTeacherDisabled ? 'Disabled' : `${classTeachers.length} Active`,
      icon: GraduationCap,
      path: '/hod/faculty/class-teacher',
      disabled: classTeacherDisabled,
    },
    {
      key: 'leave',
      title: 'Leave Management',
      subtitle: 'Review faculty leaves and duty requests.',
      badge: 'Leaves',
      icon: Calendar,
      path: '/hod/faculty/leave',
    },
    {
      key: 'substitutions',
      title: 'Substitutions',
      subtitle: 'Manage period substitutions and coverage.',
      badge: `${substitutions.length} Subs`,
      icon: Repeat,
      path: '/hod/faculty/substitutions',
    },
    {
      key: 'log-book',
      title: 'Log Book',
      subtitle: 'Monitor topics taught and period logs.',
      badge: `${logBookEntries.length} Logs`,
      icon: BookOpenCheck,
      path: '/hod/faculty/log-book',
    },
    ...(isSecondLanguageDept
      ? []
      : [
          {
            key: 'external',
            title: 'External',
            subtitle: 'View outgoing students in Language, MDC, Minor 1 & Minor 2 courses.',
            badge: 'Outgoing',
            icon: ExternalLink,
            path: '/hod/external-students',
          },
        ]),
  ];

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 animate-fadeIn pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-[#158074] uppercase tracking-wider mb-1">
            FACULTY MANAGEMENT
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Faculty Management Hub
          </h2>
          <p className="text-xs text-slate-500 mt-1 font-normal">
            Manage faculty profiles, workload distributions, substitutions, and log books.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer transition"
          >
            <UserPlus className="w-3.5 h-3.5" /> Add Faculty
          </button>
          <button
            type="button"
            onClick={loadHubData}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`}
            />{' '}
            Refresh
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {fetchError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{fetchError}</span>
          <button
            type="button"
            onClick={loadHubData}
            className="ml-auto underline font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Card Grid Layout matching reference style */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
        {hubCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.key}
              role="button"
              tabIndex={card.disabled ? -1 : 0}
              onClick={() => !card.disabled && navigate(card.path)}
              onKeyDown={(e) => {
                if (!card.disabled && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  navigate(card.path);
                }
              }}
              className={`rounded-3xl p-5 sm:p-6 border shadow-[0_2px_12px_rgba(15,23,42,0.03)] transition-all flex flex-col justify-between min-h-[168px] ${
                card.disabled
                  ? 'bg-slate-50 border-slate-200/70 opacity-75 cursor-not-allowed'
                  : 'bg-white border-slate-200/80 hover:border-[#158074]/50 hover:shadow-md cursor-pointer group'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#e6f4f1] text-[#158074] flex items-center justify-center shrink-0 group-hover:bg-[#158074] group-hover:text-white transition-colors">
                  <Icon className="w-5 h-5 stroke-[1.9]" />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                    {card.badge}
                  </span>
                  <div className="w-8 h-8 rounded-xl bg-[#eef8f6] text-[#158074] flex items-center justify-center group-hover:bg-[#158074] group-hover:text-white transition-colors shrink-0">
                    <ArrowUpRight className="w-4 h-4 stroke-[2.2]" />
                  </div>
                </div>
              </div>

              <div className="mt-5">
                <h3 className="text-base font-bold text-slate-900 tracking-tight group-hover:text-[#085447] transition-colors">
                  {card.title}
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{card.subtitle}</p>
              </div>
            </div>
          );
        })}
      </div>

      <AddFacultyModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        departmentLabel={faculty[0]?.department_name || ''}
        onCreated={(res) => {
          setSuccessMsg(res?.message || 'Faculty member added to your department.');
          loadHubData();
          setTimeout(() => setSuccessMsg(''), 4500);
        }}
      />
    </div>
  );
}