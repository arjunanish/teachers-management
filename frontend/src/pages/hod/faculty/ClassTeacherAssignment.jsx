import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function ClassTeacherAssignment() {
  const navigate = useNavigate();
  const [faculty, setFaculty] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classTeacher, setClassTeacher] = useState('');
  const [classTeacherClass, setClassTeacherClass] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    const fetchData = async () => {
      const [fData, cData] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => []),
        hodService.getClasses().catch(() => [])
      ]);
      setFaculty(Array.isArray(fData) ? fData : fData?.results || []);
      setClasses(Array.isArray(cData) ? cData : cData?.results || []);
    };
    fetchData();
  }, []);

  const handleAssign = async (e) => {
    e.preventDefault();
    if (!classTeacher || !classTeacherClass) return;
    try {
      setLoading(true);
      const res = await hodService.assignClassTeacher(classTeacher, classTeacherClass);
      setMsg({ type: 'success', text: res.message || 'Class Teacher assigned successfully.' });
      setClassTeacher('');
      setClassTeacherClass('');
    } catch (err) {
      setMsg({ type: 'error', text: err.response?.data?.detail || 'Assignment failed.' });
    } finally {
      setLoading(false);
      setTimeout(() => setMsg(null), 3000);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
      <div>
        <button
          onClick={() => navigate('/hod/faculty')}
          className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
        </button>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
          Class Teacher Assignment
        </h2>
        <p className="text-xs text-slate-400 font-medium">Designate primary cohort mentors and administrative advisors.</p>
      </div>

      {msg && (
        <div className={`p-4 rounded-xl text-xs font-bold flex items-center gap-2 ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg.text}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-2xs max-w-xl space-y-4">
        <form onSubmit={handleAssign} className="space-y-3.5 text-xs">
          <div>
            <label className="block text-slate-700 font-bold mb-1">Select Faculty Member</label>
            <select
              required
              value={classTeacher}
              onChange={e => setClassTeacher(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-teal-700"
            >
              <option value="">Select faculty member...</option>
              {faculty.map(t => (
                <option key={t.id} value={t.id}>
                  {t.full_name || t.username} ({t.employee_id || 'ID'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">Select Class Cohort</label>
            <select
              required
              value={classTeacherClass}
              onChange={e => setClassTeacherClass(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold outline-none focus:border-teal-700"
            >
              <option value="">Select class cohort...</option>
              {classes.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name || `Year ${c.year_number}`} ({c.academic_year_name || 'Academic Year'})
                </option>
              ))}
            </select>
          </div>

          <button
            disabled={loading}
            className="w-full py-2.5 bg-[#093c37] hover:bg-[#072c28] text-white font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Confirm Class Teacher Assignment'}
          </button>
        </form>
      </div>
    </div>
  );
}
