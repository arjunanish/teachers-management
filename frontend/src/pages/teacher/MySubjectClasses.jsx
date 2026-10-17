// frontend/src/pages/teacher/MySubjectClasses.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Users, Layers, ArrowRight, CheckSquare, Award, Clock } from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function MySubjectClasses() {
  const navigate = useNavigate();
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchClasses = async () => {
      try {
        setLoading(true);
        const data = await teacherService.getMySubjectAssignments();
        setAssignments(Array.isArray(data) ? data : data?.results || []);
      } catch (err) {
        console.error('Failed to load subject teaching assignments:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchClasses();
  }, []);

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 animate-fadeIn pb-12">
      <div>
        <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
          CURRICULUM TEACHING ALLOCATIONS
        </p>
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
          My Subject Classes
        </h1>
        <p className="text-xs text-slate-400 font-medium">
          Manage rosters, lecture attendance rolls, and assessment marks for your authorized papers.
        </p>
      </div>

      {loading ? (
        <div className="py-24 text-center text-xs text-slate-400">Loading teaching allocations...</div>
      ) : assignments.length === 0 ? (
        <div className="p-12 text-center bg-white rounded-2xl border border-slate-100 text-slate-400 text-xs">
          No active course or elective allocations assigned to your profile.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {assignments.map((assign) => (
            <div
              key={assign.id}
              className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between space-y-4 hover:border-teal-600 transition group"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                    {assign.subject_code}
                  </span>
                  {assign.is_elective && (
                    <span className="text-[9.5px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                      Elective Basket
                    </span>
                  )}
                </div>

                <h3 className="font-bold text-base text-slate-900 group-hover:text-teal-800 transition line-clamp-1">
                  {assign.subject_name}
                </h3>
                <p className="text-xs font-semibold text-slate-500">
                  {assign.academic_class_name} · Sem {assign.semester_number}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1 font-semibold text-slate-700">
                  <Users className="w-3.5 h-3.5 text-slate-400" /> {assign.enrolled_count} Students
                </span>
                <button
                  type="button"
                  onClick={() => navigate(`/teacher/subject-workspace/${assign.id}`)}
                  className="px-3.5 py-1.5 bg-slate-50 hover:bg-[#0f766e] text-slate-700 hover:text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                >
                  Workspace <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}