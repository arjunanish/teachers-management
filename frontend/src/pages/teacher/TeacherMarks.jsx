import React, { useState, useEffect } from 'react';
import {
  Award,
  BookOpen,
  Plus,
  Save,
  Send,
  AlertCircle,
  CheckCircle2,
  Lock,
  Loader2,
  RefreshCw,
  X
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherMarks() {
  const [assessments, setAssessments] = useState([]);
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('');
  const [sheetData, setSheetData] = useState(null);
  const [marksState, setMarksState] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Modal to create a new assessment
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [myClasses, setMyClasses] = useState([]);
  const [newAssessForm, setNewAssessForm] = useState({
    name: '',
    assignmentId: '',
    maxMarks: '50'
  });

  const loadInitialData = async () => {
    try {
      setLoading(true);
      const [assessRes, classesRes] = await Promise.all([
        teacherService.getAssessments(),
        teacherService.getMySubjectAssignments()
      ]);
      const assessList = Array.isArray(assessRes) ? assessRes : assessRes?.results || [];
      const classList = Array.isArray(classesRes) ? classesRes : classesRes?.results || [];
      setAssessments(assessList);
      setMyClasses(classList);

      if (assessList.length > 0 && !selectedAssessmentId) {
        setSelectedAssessmentId(String(assessList[0].id));
      }
    } catch (err) {
      console.error('Failed to load assessments:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadSheet = async (assessId) => {
    if (!assessId) return;
    try {
      setLoading(true);
      const res = await teacherService.getAssessmentSheet(assessId);
      setSheetData(res);

      const initialMap = {};
      res.roster?.forEach((item) => {
        initialMap[item.enrollment_id] = {
          marks_obtained: item.marks_obtained !== null ? String(item.marks_obtained) : '',
          is_absent: Boolean(item.is_absent),
          remarks: item.remarks || ''
        };
      });
      setMarksState(initialMap);
    } catch (err) {
      console.error('Failed to load marksheet:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedAssessmentId) {
      loadSheet(selectedAssessmentId);
    }
  }, [selectedAssessmentId]);

  const handleInputChange = (enrollmentId, field, value) => {
    setMarksState((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        [field]: value
      }
    }));
  };

  const handleSave = async (actionType) => {
    if (!selectedAssessmentId) return;
    try {
      setSaving(true);
      setFeedback(null);

      const marksArray = Object.entries(marksState).map(([enrollmentId, vals]) => ({
        enrollment: Number(enrollmentId),
          enrollment_id: Number(enrollmentId),
        marks_obtained: vals.marks_obtained !== '' ? Number(vals.marks_obtained) : null,
        is_absent: vals.is_absent,
        remarks: vals.remarks
      }));

      const res = await teacherService.saveAssessmentMarks({
        assessment_id: Number(selectedAssessmentId),
        action: actionType,
        marks: marksArray
      });

      setFeedback({ type: 'success', text: res.message });
      await loadSheet(selectedAssessmentId);
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.detail || 'Failed to save marks. Check max marks limit.'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAssessment = async (e) => {
    e.preventDefault();
    const selAssign = myClasses.find((c) => String(c.id) === String(newAssessForm.assignmentId));
    if (!selAssign) return;

    try {
      setSaving(true);
      await teacherService.createAssessment({
        name: newAssessForm.name,
        academic_class: selAssign.academic_class_id,
        subject: selAssign.subject_id,
        max_marks: Number(newAssessForm.maxMarks)
      });
      setIsModalOpen(false);
      setNewAssessForm({ name: '', assignmentId: '', maxMarks: '50' });
      await loadInitialData();
    } catch (err) {
      alert(err.response?.data?.detail || 'Failed to create assessment.');
    } finally {
      setSaving(false);
    }
  };

  const isLocked = ['SUBMITTED', 'LOCKED', 'APPROVED'].includes(sheetData?.status) || sheetData?.roster?.some((r) => r.status === 'SUBMITTED' || r.status === 'APPROVED');

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
            INTERNAL EVALUATION WORKSPACE
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1.5">
            Internal Marks Entry
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Record continuous assessment scores for assigned curriculum papers and submit to HOD.
          </p>
        </div>

        <button
          onClick={() => setIsModalOpen(true)}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Create Assessment
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Assessment Selector Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="w-full sm:w-96">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Active Assessment
          </label>
          <select
            value={selectedAssessmentId}
            onChange={(e) => setSelectedAssessmentId(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
          >
            {assessments.length === 0 ? (
              <option value="">No assessments created</option>
            ) : (
              assessments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.subject_name || a.subject_code} ({a.academic_class_name})
                </option>
              ))
            )}
          </select>
        </div>

        {sheetData && (
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-slate-700">
              Max Marks: <strong className="text-teal-800">{sheetData.max_marks}</strong>
            </span>
            {isLocked && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                <Lock className="w-3 h-3" /> Submitted / Locked
              </span>
            )}
          </div>
        )}
      </div>

      {/* Marksheet Table */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] overflow-hidden">
        {loading ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading marksheet roster...</div>
        ) : !sheetData?.roster?.length ? (
          <div className="py-20 text-center text-xs text-slate-400">
            No students registered for this assessment.
          </div>
        ) : (
          <div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                  <tr>
                    <th className="py-3 px-4 w-28">Roll No</th>
                    <th className="py-3 px-4">Student Name</th>
                    <th className="py-3 px-4 text-center w-36">Marks (Max {sheetData.max_marks})</th>
                    <th className="py-3 px-4 text-center w-28">Absent</th>
                    <th className="py-3 px-4 text-center w-32">Status</th>
                    <th className="py-3 px-4">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {sheetData.roster.map((st) => {
                    const currentVal = marksState[st.enrollment_id] || {};
                    return (
                      <tr key={st.enrollment_id} className="hover:bg-slate-50/50 transition">
                        <td className="py-3 px-4 font-mono font-bold text-slate-700">{st.roll_number}</td>
                        <td className="py-3 px-4 font-bold text-slate-900">{st.student_name}</td>
                        <td className="py-3 px-4 text-center">
                          <input
                            type="number"
                            min="0"
                            max={sheetData.max_marks}
                            step="0.5"
                            disabled={isLocked || currentVal.is_absent}
                            value={currentVal.marks_obtained || ''}
                            onChange={(e) =>
                              handleInputChange(st.enrollment_id, 'marks_obtained', e.target.value)
                            }
                            placeholder="0.0"
                            className="w-20 text-center py-1.5 px-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold outline-none focus:border-teal-700 disabled:opacity-40"
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          <input
                            type="checkbox"
                            disabled={isLocked}
                            checked={currentVal.is_absent || false}
                            onChange={(e) =>
                              handleInputChange(st.enrollment_id, 'is_absent', e.target.checked)
                            }
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-4 h-4 cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              st.status === 'APPROVED'
                                ? 'bg-emerald-50 text-emerald-800'
                                : st.status === 'SUBMITTED'
                                ? 'bg-indigo-50 text-indigo-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {st.status}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="text"
                            disabled={isLocked}
                            value={currentVal.remarks || ''}
                            onChange={(e) =>
                              handleInputChange(st.enrollment_id, 'remarks', e.target.value)
                            }
                            placeholder="Optional remark"
                            className="w-full py-1 px-2 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-teal-700"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Submission Actions */}
            {!isLocked && (
              <div className="p-4 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave('SAVE_DRAFT')}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Save Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave('SUBMIT_HOD')}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Submit to HOD
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create Assessment Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Create New Assessment</h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAssessment} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Select Subject Paper *</label>
                <select
                  required
                  value={newAssessForm.assignmentId}
                  onChange={(e) =>
                    setNewAssessForm({ ...newAssessForm, assignmentId: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                >
                  <option value="">Choose teaching assignment...</option>
                  {myClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.subject_code} · {c.subject_name} ({c.academic_class_name})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Assessment Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Internal Test 1, Assignment 1"
                  value={newAssessForm.name}
                  onChange={(e) =>
                    setNewAssessForm({ ...newAssessForm, name: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Maximum Marks *</label>
                <input
                  type="number"
                  required
                  min="1"
                  max="100"
                  value={newAssessForm.maxMarks}
                  onChange={(e) =>
                    setNewAssessForm({ ...newAssessForm, maxMarks: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs"
                >
                  Create Assessment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
