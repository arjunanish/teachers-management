import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Search,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Clock,
  BookOpen,
  X,
  Printer,
  ChevronRight,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherStudents() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterShortageOnly, setFilterShortageOnly] = useState(false);

  // Dossier modal state
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [dossier, setDossier] = useState(null);
  const [dossierLoading, setDossierLoading] = useState(false);

  const fetchRoster = async () => {
    try {
      setLoading(true);
      const res = await teacherService.getClassRoster();
      setData(res);
    } catch (err) {
      console.error('Failed to load class roster:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoster();
  }, []);

  const handleOpenDossier = async (studentId) => {
    setSelectedStudentId(studentId);
    setDossier(null);
    try {
      setDossierLoading(true);
      const res = await teacherService.getStudentDossier(studentId);
      setDossier(res);
    } catch (err) {
      console.error('Failed to load student dossier:', err);
    } finally {
      setDossierLoading(false);
    }
  };

  const filteredStudents = useMemo(() => {
    if (!data?.students) return [];
    return data.students.filter((st) => {
      const matchSearch =
        st.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        st.roll_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
        st.admission_number.toLowerCase().includes(searchQuery.toLowerCase());
      const matchShortage = filterShortageOnly ? st.has_shortage : true;
      return matchSearch && matchShortage;
    });
  }, [data, searchQuery, filterShortageOnly]);

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
            {data?.is_class_teacher ? `Class Roster · ${data?.class_name}` : 'Subject Student Register'}
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1.5">
            Student Register & Academic Records
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Monitor attendance percentages, detect shortages below 75%, and inspect past semester progression.
          </p>
        </div>

        <button
          onClick={() => window.print()}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition self-start sm:self-auto cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5 text-slate-500" /> Print Register
        </button>
      </div>

      {/* Filter / Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by name, roll no, admission no..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
          />
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setFilterShortageOnly(!filterShortageOnly)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              filterShortageOnly
                ? 'bg-amber-500 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Shortage Only (&lt; 75%)</span>
          </button>
        </div>
      </div>

      {/* Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] overflow-hidden">
        {loading ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading student records...</div>
        ) : filteredStudents.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400">No students found matching your criteria.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Admission No</th>
                  <th className="py-3 px-4 text-center">Sessions Attended</th>
                  <th className="py-3 px-4 text-center">Cumulative Attendance</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredStudents.map((st) => (
                  <tr key={st.enrollment_id} className="hover:bg-slate-50/50 transition">
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-700">{st.roll_number}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900">{st.full_name}</div>
                      <div className="text-[11px] text-slate-400">{st.email}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-500">{st.admission_number}</td>
                    <td className="py-3.5 px-4 text-center font-semibold text-slate-700">
                      {st.attended_sessions} / {st.total_sessions}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-full text-[11px] ${
                          st.has_shortage
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        }`}
                      >
                        {st.has_shortage ? <AlertTriangle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                        {st.attendance_percentage}%
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenDossier(st.student_id)}
                        className="px-3 py-1 bg-slate-50 hover:bg-[#0f766e] text-slate-700 hover:text-white rounded-lg text-xs font-bold transition inline-flex items-center gap-1 cursor-pointer"
                      >
                        Dossier <ChevronRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Historical Progression Dossier Modal */}
      {selectedStudentId && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-black text-slate-900">Academic Progression Dossier</h3>
                <p className="text-xs text-slate-400">Cumulative semester history and published internal marks</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {dossierLoading ? (
              <div className="py-16 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-teal-600" /> Loading student history...
              </div>
            ) : dossier ? (
              <div className="space-y-4 text-xs">
                {/* Bio Summary */}
                <div className="p-3 bg-slate-50 rounded-xl flex justify-between items-center">
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">{dossier.full_name}</h4>
                    <p className="text-[11px] text-slate-500 font-mono">Admission: {dossier.admission_number}</p>
                  </div>
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                    {dossier.department}
                  </span>
                </div>

                {/* Progression Semesters */}
                <div className="space-y-3">
                  <h5 className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                    Semester Records History
                  </h5>
                  {dossier.progression_history?.map((sem) => (
                    <div key={sem.enrollment_id} className="p-3.5 border border-slate-200/80 rounded-xl space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{sem.class_name} ({sem.academic_year})</span>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          Att: {sem.attendance_percentage}%
                        </span>
                      </div>

                      {sem.marks?.length > 0 ? (
                        <div className="pt-2 border-t border-slate-100 space-y-1">
                          <span className="text-[10px] uppercase font-bold text-slate-400">Published Internal Marks:</span>
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            {sem.marks.map((m, idx) => (
                              <div key={idx} className="p-2 bg-slate-50 rounded-lg flex justify-between items-center text-[11px]">
                                <span className="font-medium text-slate-700 truncate">{m.subject_name}</span>
                                <span className="font-mono font-bold text-slate-900">
                                  {m.marks_obtained}/{m.max_marks}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400 italic pt-1">No published assessment marks for this term.</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}