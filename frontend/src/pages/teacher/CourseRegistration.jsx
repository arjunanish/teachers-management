import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Search,
  CheckCircle2,
  Edit2,
  X,
  Loader2,
  Save,
  BookOpen,
  Check,
  AlertCircle
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function CourseRegistration({ onBack, onSelectStudentProfile }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [config, setConfig] = useState(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Selected Basket Items Set (normalized as Strings)
  const [selectedItemIds, setSelectedItemIds] = useState(new Set());

  const loadAudit = async () => {
    try {
      setLoading(true);
      const res = await teacherService.getCourseRegistrationAudit();
      setData(res);
    } catch (err) {
      console.error('Failed to load audit:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudit();
  }, []);

  const handleOpenAssignModal = async (student) => {
    try {
      setSelectedStudent(student);
      setIsModalOpen(true);
      setConfigLoading(true);

      const studentId = student.student_id || student.id;
      const enrollmentId = student.enrollment_id;

      const cfg = await teacherService.getRegistrationConfig(studentId, enrollmentId);
      setConfig(cfg);

      const papers = cfg?.available_papers || [];
      const validPaperIds = new Set(papers.map((p) => String(p.item_id)));

      // 1. നിലവിലുള്ള രജിസ്ട്രേഷനുകളിൽ നിന്ന് ഇപ്പോൾ ലഭ്യമായ ആ 6 എണ്ണത്തിൽ പെട്ടവ മാത്രം എടുക്കുന്നു
      // (പഴയ 10 എണ്ണത്തിൽ പെട്ട മറ്റ് സെമസ്റ്ററുകളിലെ സബ്ജക്റ്റുകൾ ഇവിടെ ഫിൽട്ടർ ചെയ്യപ്പെടും)
      const currentRegistered = (cfg?.already_registered_ids || [])
        .map(String)
        .filter((id) => validPaperIds.has(id));

      const currentIds = new Set(currentRegistered);

      // 2. ഈ 6 എണ്ണത്തിൽ ഒന്നും രജിസ്റ്റർ ചെയ്തിട്ടില്ലെങ്കിലോ ആദ്യമായി അസൈൻ ചെയ്യുമ്പോഴോ
      // ഈ 6 സബ്ജക്റ്റുകളും ഡീഫോൾട്ടായി ടിക്ക് ചെയ്യുന്നു
      if (currentIds.size === 0 && papers.length > 0) {
        papers.forEach((p) => currentIds.add(String(p.item_id)));
      }

      setSelectedItemIds(currentIds);
    } catch (err) {
      console.error('Failed to fetch registration config:', err);
    } finally {
      setConfigLoading(false);
    }
  };

  const togglePaperSelection = (itemId) => {
    const idStr = String(itemId);
    const updated = new Set(selectedItemIds);
    if (updated.has(idStr)) {
      updated.delete(idStr);
    } else {
      updated.add(idStr);
    }
    setSelectedItemIds(updated);
  };

  const handleSaveRegistration = async () => {
    if (!selectedStudent) return;
    try {
      setIsSaving(true);
      const finalIds = Array.from(selectedItemIds);

      await teacherService.saveCompleteRegistration({
        enrollment_id: selectedStudent.enrollment_id,
        student_id: selectedStudent.student_id || selectedStudent.id,
        selected_item_ids: finalIds
      });

      setIsModalOpen(false);
      await loadAudit();
    } catch (err) {
      alert('Failed to save registration: ' + (err?.response?.data?.detail || err.message));
    } finally {
      setIsSaving(false);
    }
  };

  const filteredStudents = (data?.students || []).filter((s) => {
    const q = searchQuery.toLowerCase().trim();
    const matchQ =
      !q ||
      s.full_name?.toLowerCase().includes(q) ||
      s.student_name?.toLowerCase().includes(q) ||
      String(s.roll_number).toLowerCase().includes(q);
    const matchStatus = statusFilter === 'ALL' || s.status === statusFilter;
    return matchQ && matchStatus;
  });

  const getBadgeStyle = (type) => {
    const t = String(type || '').toUpperCase();
    if (t.includes('CORE')) return 'bg-blue-50 text-blue-700 border-blue-200';
    if (t.includes('ELECTIVE')) return 'bg-purple-50 text-purple-700 border-purple-200';
    if (t.includes('SEC')) return 'bg-amber-50 text-amber-800 border-amber-200';
    if (t.includes('VAC')) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  // Resolved list of papers for the modal
  const modalPapers =
    config?.available_papers || [
      ...(config?.core_subjects || []),
      ...(config?.elective_options || [])
    ];

  const targetCount = config?.required_count || 6;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Students</span>
          </button>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Course Registration</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            FYUGP Basket Course Allocation · {data?.class_name || 'Class Cohort'}
          </p>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <span className="text-[11px] font-medium text-slate-400 block">Enrolled students</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">
            {data?.metrics?.total_enrolled ?? data?.total_students ?? 0}
          </span>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <span className="text-[11px] font-medium text-slate-400 block">Registration completed</span>
          <span className="text-2xl font-black text-emerald-800 mt-1 block">
            {data?.metrics?.registered_count ?? data?.completed_count ?? 0}
          </span>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <span className="text-[11px] font-medium text-slate-400 block">Pending allocation</span>
          <span className="text-2xl font-black text-amber-700 mt-1 block">
            {data?.metrics?.pending_count ?? data?.pending_count ?? 0}
          </span>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <span className="text-[11px] font-medium text-slate-400 block">Active Baskets</span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">
            {data?.baskets?.length || 1}
          </span>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[260px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search student or roll no..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none shadow-xs cursor-pointer"
        >
          <option value="ALL">All status ({data?.students?.length || 0})</option>
          <option value="Registered">Registered</option>
          <option value="Pending">Pending</option>
        </select>
      </div>

      {/* Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Student Name / ID</th>
                <th className="py-3 px-4 text-center">Roll No</th>
                <th className="py-3 px-4">Registered Package</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center">Course Allocation</th>
                <th className="py-3 px-4 text-center">360° Profile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.map((s) => {
                const isRegistered = s.status === 'Registered';
                return (
                  <tr key={s.student_id || s.enrollment_id} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{s.full_name || s.student_name}</div>
                      <div className="text-[10px] font-mono text-slate-400">{s.admission_number || s.student_id}</div>
                    </td>
                    <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                      {s.roll_number || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5 max-w-md">
                        {s.registered_package?.length > 0 ? (
                          s.registered_package.map((pkg, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200"
                            >
                              {pkg}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-400 italic">No courses registered</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          isRegistered
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        onClick={() => handleOpenAssignModal(s)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 ${
                          isRegistered
                            ? 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'
                            : 'bg-indigo-700 hover:bg-indigo-800 text-white'
                        }`}
                      >
                        {isRegistered ? (
                          <>
                            <Edit2 className="w-3 h-3 text-slate-500" />
                            <span>Edit Package</span>
                          </>
                        ) : (
                          <span>Assign Package</span>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        onClick={() => onSelectStudentProfile && onSelectStudentProfile(s.student_id)}
                        className="text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer"
                      >
                        Profile &rarr;
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* DYNAMIC SELECTION MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Course Package Allocation · {selectedStudent?.full_name || selectedStudent?.student_name}
                </h2>
                <p className="text-xs text-slate-500">
                  {config?.class_name || data?.class_name} · Semester {config?.semester || 5}
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {configLoading ? (
              <div className="py-12 flex flex-col items-center justify-center space-y-2">
                <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
                <span className="text-xs font-bold text-slate-500">Loading allocated papers...</span>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Status Bar */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    Allocated Subjects for this Cohort:
                  </span>
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                      selectedItemIds.size === targetCount
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-amber-50 text-amber-800 border-amber-300'
                    }`}
                  >
                    Selected: {selectedItemIds.size} / {targetCount}
                  </span>
                </div>

                {/* Available Papers Grid */}
                <div className="grid grid-cols-1 gap-2.5">
                  {modalPapers.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200 flex flex-col items-center gap-2">
                      <AlertCircle className="w-6 h-6 text-amber-500" />
                      <span className="text-xs font-bold text-slate-600">
                        No allocated subjects found for this class.
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Please assign subjects to teachers under Subject Allocation first.
                      </span>
                    </div>
                  ) : (
                    modalPapers.map((paper) => {
                      const isSelected = selectedItemIds.has(String(paper.item_id));
                      return (
                        <div
                          key={paper.item_id}
                          onClick={() => togglePaperSelection(paper.item_id)}
                          className={`p-3.5 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                            isSelected
                              ? 'bg-[#085447]/5 border-[#085447] shadow-xs'
                              : 'bg-white border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-5 h-5 rounded-md flex items-center justify-center border transition ${
                                isSelected
                                  ? 'bg-[#085447] border-[#085447] text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </div>
                            <div>
                              <div className="font-bold text-xs text-slate-900">{paper.name}</div>
                              <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                {paper.code} · Faculty:{' '}
                                <span className="font-semibold text-slate-700">
                                  {paper.faculty_name || 'Faculty Assigned'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getBadgeStyle(paper.paper_type)}`}>
                              {paper.paper_type || 'CORE'}
                            </span>
                            <span className="text-[10px] font-bold text-slate-400">
                              {paper.credits || 4} Cr
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRegistration}
                disabled={isSaving || configLoading || modalPapers.length === 0}
                className="px-5 py-2 bg-[#085447] hover:bg-[#064237] disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Package ({selectedItemIds.size})</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}