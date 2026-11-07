import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  Languages, 
  Save, 
  Loader2, 
  CheckCircle2, 
  Search, 
  Filter,
  GraduationCap
} from 'lucide-react';
import apiClient from '../../../api/client';

export default function LanguageCrossAllocation() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [semester, setSemester] = useState('1');
  const [data, setData] = useState({ language_teachers: [], classes: [] });
  const [selectedAssignments, setSelectedAssignments] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState(null);

  const fetchWorkload = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/academics/cross-allocation/cross-language-workload/', {
        params: { semester }
      });
      setData(res.data);

      // Pre-fill active assignments
      const initialMap = {};
      (res.data.classes || []).forEach(cls => {
        cls.slots.forEach(slot => {
          if (slot.assigned_teacher_id) {
            initialMap[`${cls.class_id}_${slot.basket_item_id}`] = slot.assigned_teacher_id;
          }
        });
      });
      setSelectedAssignments(initialMap);
    } catch (err) {
      console.error('Failed to load language workload:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWorkload();
  }, [semester]);

  const handleTeacherChange = (classId, itemId, teacherId) => {
    setSelectedAssignments(prev => ({
      ...prev,
      [`${classId}_${itemId}`]: teacherId ? parseInt(teacherId, 10) : null
    }));
  };

  const handleSaveAll = async () => {
    try {
      setSaving(true);
      setFeedback(null);

      const allocations = Object.entries(selectedAssignments).map(([key, teacherId]) => {
        const [classId, basketItemId] = key.split('_');
        return {
          class_id: parseInt(classId, 10),
          basket_item_id: parseInt(basketItemId, 10),
          teacher_id: teacherId
        };
      });

      const res = await apiClient.post('/academics/cross-allocation/save-cross-allocation/', {
        allocations
      });

      setFeedback({ type: 'success', text: res.data.message });
      await fetchWorkload();
    } catch (err) {
      setFeedback({ 
        type: 'error', 
        text: err.response?.data?.detail || 'Failed to save faculty assignments.' 
      });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  const filteredClasses = (data.classes || []).filter(cls => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return cls.class_name.toLowerCase().includes(q) || 
           cls.department_name.toLowerCase().includes(q);
  });

  return (
    <div className="w-full max-w-[1600px] space-y-5 pb-16 font-sans text-slate-800">
      
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-teal-800 font-bold text-xs uppercase tracking-wider">
            <Languages className="w-4 h-4" /> Language Department Central Allocation
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-0.5">
            Cross-Department Faculty Allocation
          </h1>
          <p className="text-xs text-slate-400">
            Assign Language Department faculty across external departments (BCA, BBA, B.Com, etc.)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={semester}
            onChange={(e) => setSemester(e.target.value)}
            className="px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-[#085447] outline-none cursor-pointer shadow-xs"
          >
            <option value="1">Semester 1 (English AEC & Languages)</option>
            <option value="2">Semester 2 (English AEC & Languages)</option>
            <option value="3">Semester 3 (Language MDC Stream)</option>
          </select>

          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || loading}
            className="flex items-center gap-2 px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-50 cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save All Allocations
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`p-4 rounded-2xl text-xs font-bold border transition ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex items-center justify-between">
        <div className="relative min-w-[300px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search class or degree department..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium"
          />
        </div>
        <span className="text-xs font-bold text-slate-400">
          {filteredClasses.length} Target Classes Requiring Language Faculty
        </span>
      </div>

      {/* Classes Grid */}
      {loading ? (
        <div className="py-24 text-center text-slate-400 flex flex-col items-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <span className="text-xs font-bold">Loading cross-department workload...</span>
        </div>
      ) : filteredClasses.length === 0 ? (
        <div className="py-20 text-center text-slate-400 bg-white rounded-2xl border border-dashed border-slate-200">
          <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-xs font-bold text-slate-700">No classes require language allocation for Semester {semester}.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredClasses.map((cls) => (
            <div key={cls.class_id} className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-900">{cls.class_name}</h3>
                  <p className="text-[11px] text-slate-400">{cls.department_name} ({cls.department_code})</p>
                </div>
                <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                  {cls.slots.length} Language Papers
                </span>
              </div>

              <div className="space-y-3">
                {cls.slots.map((slot) => {
                  const key = `${cls.class_id}_${slot.basket_item_id}`;
                  const currentTeacher = selectedAssignments[key] || '';

                  return (
                    <div key={slot.basket_item_id} className="p-3 bg-slate-50/70 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] font-bold bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-700">
                            {slot.subject_code}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {slot.subject_name}
                          </span>
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400">
                          {slot.paper_type}
                        </span>
                      </div>

                      <div className="w-56 shrink-0">
                        <select
                          value={currentTeacher}
                          onChange={(e) => handleTeacherChange(cls.class_id, slot.basket_item_id, e.target.value)}
                          className="w-full p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                        >
                          <option value="">-- Assign Faculty --</option>
                          {data.language_teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
}