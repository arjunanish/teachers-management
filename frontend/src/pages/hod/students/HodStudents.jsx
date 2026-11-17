// frontend/src/pages/hod/HodStudents.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Calendar, 
  User, 
  ClipboardList, 
  GraduationCap, 
  BookOpen, 
  BookMarked, 
  ShieldAlert, 
  ArrowUpRight,
  Search,
  Loader2,
  ArrowLeftRight
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';

export default function HodStudents() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [loading, setLoading] = useState(true);

  const deptCode = user?.department_code || user?.department?.code || 'BCA';


  // കോളേജ് ബാസ്കറ്റ് എപിഐ മാത്രം ഫെച്ച് ചെയ്യുന്നു
  useEffect(() => {
    let isMounted = true;
    const fetchCohorts = async () => {
      try {
        setLoading(true);
        // /academics/classes/ മാറ്റി /academics/course-baskets/ വിളിക്കുന്നു
        const res = await hodService.getCourseBaskets();
        const list = Array.isArray(res) ? res : res?.results || [];
        
        if (isMounted) {
          const baskets = list.map(b => ({
            id: b.academic_class || b.academic_class_id || b.id,
            basket_id: b.id,
            sem_number: b.semester_number,
            batch: b.admission_batch || b.academic_year_name || '2024-2027',
            sem_display: `Semester ${b.semester_number} (${b.year_of_study === 3 ? '3rd' : b.year_of_study === 2 ? '2nd' : '1st'} Year) · ${b.admission_batch || b.academic_year_name || ''}`
          }));

          setClasses(baskets);
          if (baskets.length > 0) {
            setSelectedClassId(String(baskets[0].id));
          }
        }
      } catch (err) {
        console.error('Failed to load active baskets:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    fetchCohorts();
    return () => { isMounted = false; };
  }, []);

  const studentCards = [
    { 
      id: 'attendance', 
      title: 'Attendance', 
      description: 'View daily attendance and shortage flags across cohorts.', 
      icon: Calendar,
      path: '/hod/students/attendance'
    },
    { 
      id: 'profile', 
      title: 'Profile', 
      description: 'Personal details, guardian contacts, and academic enrollment.', 
      icon: User,
      path: '/hod/students/profile'
    },
    { 
      id: 'course-registration', 
      title: 'Course Registration', 
      description: 'Check Minor, MDC and Core basket paper allocation status.', 
      icon: BookMarked,
      path: '/hod/students/course-registration'
    },
    
    { 
      id: 'notes', 
      title: 'Notes & Materials', 
      description: 'Study materials and PDFs uploaded by teachers for curriculum papers.', 
      icon: BookOpen,
      path: '/hod/students/notes'
    },
    { 
      id: 'internals', 
      title: 'Internals', 
      description: 'Internal assessment component marks and publication status.', 
      icon: ClipboardList,
      path: '/hod/students/internals'
    },
    { 
      id: 'results', 
      title: 'Results', 
      description: 'Semester GPA, provisional marks, and overall pass/fail status.', 
      icon: GraduationCap,
      path: '/hod/students/results'
    },
    { 
      id: 'disciplinary', 
      title: 'Disciplinary', 
      description: 'Documented student conduct records and resolutions.', 
      icon: ShieldAlert,
      path: '/hod/students/disciplinary'
    }
  ];

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col justify-start gap-4 pb-12 font-sans">
      <div className="space-y-0.5 shrink-0">
        <p className="text-[10.5px] font-bold text-teal-700 uppercase tracking-wider">
          ACADEMIC MANAGEMENT · DEPARTMENT OF {deptCode}
        </p>
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-tight">
          Students Hub
        </h1>
        <p className="text-xs text-slate-500 font-normal">
          Select a category to inspect student records, attendance, and learning materials.
        </p>
      </div>

      {/* Top Filter Bar */}
      <div className="bg-white rounded-2xl p-3 border border-slate-100 shadow-2xs shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <label className="text-xs font-bold text-slate-600">Active class:</label>
          <select 
            value={selectedClassId} 
            onChange={(e) => setSelectedClassId(e.target.value)} 
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
          >
            {classes.map(c => (
              <option key={c.id} value={c.id}>
                {c.sem_display} {c.academic_year_name ? `· ${c.academic_year_name}` : ''}
              </option>
            ))}
          </select>
        </div>

        <span className="text-xs text-slate-400 font-medium">
          Total Running Batches: <strong className="text-slate-700">{classes.length}</strong>
        </span>
      </div>

      {/* 7 Interactive Student Module Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 xl:gap-4 shrink-0">
        {studentCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.id}
              onClick={() => navigate(card.path, { state: { classId: selectedClassId } })}
              className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:shadow-md hover:border-teal-300 transition-all cursor-pointer flex flex-col justify-between group min-h-[135px]"
            >
              <div className="flex items-start justify-between">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                  <Icon className="w-5 h-5 stroke-[1.8]" />
                </div>
                <div className="w-6 h-6 rounded-full bg-slate-100 text-teal-700 flex items-center justify-center group-hover:bg-teal-700 group-hover:text-white transition-colors">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </div>
              </div>

              <div className="mt-4 space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 group-hover:text-teal-800 transition">
                  {card.title}
                </h3>
                <p className="text-[11px] leading-relaxed text-slate-400 font-normal">
                  {card.description}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}