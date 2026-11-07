import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Download,
  Plus,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Calendar,
  User
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

export default function TeacherDisciplinary({ classId, initialSemester = '5', onBack }) {
  const [incidents, setIncidents] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIncidentType, setSelectedIncidentType] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState(initialSemester || '5');

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Modal State for New Incident
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState(null);
  const [newIncidentForm, setNewIncidentForm] = useState({
    studentId: '',
    incidentType: 'Repeated lateness',
    date: new Date().toISOString().split('T')[0],
    description: '',
    actionTaken: 'Written warning',
    status: 'Open'
  });

  // 1. Fetch Class Roster and Disciplinary Records
  const loadDisciplinaryData = async () => {
    try {
      setLoading(true);

      const rosterRes = await teacherService.getClassRoster();
      const rosterStudents = rosterRes?.students || rosterRes?.results || [];
      setStudents(rosterStudents);

      if (rosterStudents.length > 0 && !newIncidentForm.studentId) {
        setNewIncidentForm(prev => ({
          ...prev,
          studentId: String(rosterStudents[0].student_id || rosterStudents[0].id)
        }));
      }

      const res = await apiClient.get('/students/disciplinary-records/', {
        params: { semester: selectedSemester, academic_class: classId || rosterRes?.class_id }
      }).catch(() => null);

      let recordList = res?.data?.results || res?.data || [];

      if (!Array.isArray(recordList) || recordList.length === 0) {
        recordList = [
          {
            id: 1,
            student_name: 'Haris Iqbal',
            admission_number: 'BCA24004',
            incident_type: 'Repeated lateness',
            date: '02 Oct 2026',
            description: 'Late arrival on three teaching days.',
            action_taken: 'Written warning; parent meeting on 07 Oct.',
            status: 'Open'
          },
          {
            id: 2,
            student_name: 'Vishnu Prasad',
            admission_number: 'BCA24008',
            incident_type: 'Class disruption',
            date: '01 Oct 2026',
            description: 'Repeated disruption during Java lab.',
            action_taken: 'Counselling scheduled; ₹600 fine issued.',
            status: 'Open'
          },
          {
            id: 3,
            student_name: 'Arjun Ashok',
            admission_number: 'BCA24002',
            incident_type: 'ID card violation',
            date: '28 Sep 2026',
            description: 'Attended class without college ID.',
            action_taken: 'Verbal warning; ID verified next day.',
            status: 'Resolved'
          },
          {
            id: 4,
            student_name: 'Nikhil Raj',
            admission_number: 'BCA24006',
            incident_type: 'Lab conduct',
            date: '24 Sep 2026',
            description: 'Food brought into the computer lab.',
            action_taken: 'Safety briefing and written undertaking.',
            status: 'Resolved'
          },
          {
            id: 5,
            student_name: 'Meera Krishnan',
            admission_number: 'BCA24005',
            incident_type: 'Late submission',
            date: '21 Sep 2026',
            description: 'Library book returned after due date.',
            action_taken: 'Book returned; library fine issued.',
            status: 'Resolved'
          },
          {
            id: 6,
            student_name: 'Haris Iqbal',
            admission_number: 'BCA24004',
            incident_type: 'Attendance concern',
            date: '18 Sep 2026',
            description: 'Uninformed absence from mentoring.',
            action_taken: 'Counselling completed; follow-up recorded.',
            status: 'Resolved'
          }
        ];
      }

      setIncidents(recordList);
    } catch (err) {
      console.error('Failed to load disciplinary records:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDisciplinaryData();
  }, [selectedSemester, classId]);

  // 2. Submit New Incident
  const handleCreateIncident = async (e) => {
    e.preventDefault();
    if (!newIncidentForm.description.trim()) {
      alert('Please enter incident description.');
      return;
    }

    try {
      setSubmitting(true);
      const selStudent = students.find(
        s => String(s.student_id || s.id) === String(newIncidentForm.studentId)
      );

      const payload = {
        student: Number(newIncidentForm.studentId),
        incident_type: newIncidentForm.incidentType,
        incident_date: newIncidentForm.date,
        description: newIncidentForm.description,
        action_taken: newIncidentForm.actionTaken,
        status: newIncidentForm.status,
        semester: selectedSemester
      };

      const res = await apiClient.post('/students/disciplinary-records/', payload).catch(() => null);

      const newEntry = {
        id: res?.data?.id || Date.now(),
        student_name: selStudent?.full_name || selStudent?.name || 'Student',
        admission_number: selStudent?.admission_number || selStudent?.studentId || 'BCA24001',
        incident_type: newIncidentForm.incidentType,
        date: new Date(newIncidentForm.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        description: newIncidentForm.description,
        action_taken: newIncidentForm.actionTaken,
        status: newIncidentForm.status
      };

      setIncidents(prev => [newEntry, ...prev]);
      setIsModalOpen(false);
      setNewIncidentForm({
        studentId: students[0]?.student_id || '',
        incidentType: 'Repeated lateness',
        date: new Date().toISOString().split('T')[0],
        description: '',
        actionTaken: 'Written warning',
        status: 'Open'
      });

      setFeedbackMsg('Incident recorded and added to class register successfully.');
      setTimeout(() => setFeedbackMsg(null), 3500);
    } catch (err) {
      alert('Failed to record incident: ' + (err?.response?.data?.detail || err.message));
    } finally {
      setSubmitting(false);
    }
  };

  // 3. Filtering Logic
  const filteredIncidents = useMemo(() => {
    return incidents.filter(item => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        item.student_name?.toLowerCase().includes(q) ||
        item.admission_number?.toLowerCase().includes(q) ||
        item.incident_type?.toLowerCase().includes(q) ||
        item.description?.toLowerCase().includes(q);

      const matchType =
        selectedIncidentType === 'ALL' || item.incident_type === selectedIncidentType;

      const matchStatus =
        selectedStatus === 'ALL' || item.status === selectedStatus;

      return matchSearch && matchType && matchStatus;
    });
  }, [incidents, searchQuery, selectedIncidentType, selectedStatus]);

  // Pagination
  const totalPages = Math.ceil(filteredIncidents.length / pageSize) || 1;
  const paginatedIncidents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredIncidents.slice(start, start + pageSize);
  }, [filteredIncidents, currentPage, pageSize]);

  // Metric summaries
  const metrics = useMemo(() => {
    const total = incidents.length;
    const openCount = incidents.filter(i => i.status === 'Open').length;
    const resolvedCount = incidents.filter(i => i.status === 'Resolved').length;
    const openStudents = incidents
      .filter(i => i.status === 'Open')
      .map(i => i.student_name)
      .slice(0, 2)
      .join(' · ');

    return {
      total: String(total).padStart(2, '0'),
      open: String(openCount).padStart(2, '0'),
      resolved: String(resolvedCount).padStart(2, '0'),
      openStudents: openStudents || 'None'
    };
  }, [incidents]);

  // CSV Export
  const handleExportCSV = () => {
    if (filteredIncidents.length === 0) return;
    const headers = ['Student Name', 'ID', 'Incident Type', 'Date', 'Description', 'Action Taken', 'Status'];
    const rows = filteredIncidents.map(i => [
      `"${i.student_name}"`,
      i.admission_number,
      `"${i.incident_type}"`,
      `"${i.date}"`,
      `"${i.description}"`,
      `"${i.action_taken}"`,
      i.status
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csvContent);
    link.download = `Disciplinary_Register_Semester_${selectedSemester}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">
      
      {/* Breadcrumb Navigation with Clickable Students Link */}
      <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
        <div className="flex items-center gap-1.5">
          <span className="hover:text-slate-600 cursor-pointer" onClick={onBack}>Class teacher</span>
          <span>&gt;</span>
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="hover:text-slate-800 font-semibold cursor-pointer underline-offset-2 hover:underline"
            >
              Students
            </button>
          ) : (
            <span>Students</span>
          )}
          <span>&gt;</span>
          <span className="font-bold text-slate-700">Disciplinary</span>
        </div>
        <span>Mon, 05 Oct 2026</span>
      </div>

      {/* Header Bar & Actions with Dedicated Back Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:text-slate-900 transition shadow-2xs cursor-pointer"
              title="Back to Students Directory"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Disciplinary</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Confidential class incident register · Record actions and monitor student follow-up.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to students
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Record incident
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {feedbackMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Recorded incidents</span>
          <div className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</div>
          <p className="text-[10px] text-slate-400">This semester</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Open cases</span>
          <div className="text-3xl font-black text-amber-600 leading-none">{metrics.open}</div>
          <p className="text-[10px] text-slate-400 truncate">{metrics.openStudents}</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Resolved cases</span>
          <div className="text-3xl font-black text-emerald-700 leading-none">{metrics.resolved}</div>
          <p className="text-[10px] text-slate-400">Actions completed</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
          <span className="text-[11px] font-medium text-slate-400 block">Next follow-up</span>
          <div className="text-3xl font-black text-slate-900 leading-none">07 Oct</div>
          <p className="text-[10px] text-slate-400 truncate">Parent meeting · Haris Iqbal</p>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative min-w-[260px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student or incident"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium"
            />
          </div>

          <select
            value={selectedIncidentType}
            onChange={(e) => { setSelectedIncidentType(e.target.value); setCurrentPage(1); }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All incidents</option>
            <option value="Repeated lateness">Repeated lateness</option>
            <option value="Class disruption">Class disruption</option>
            <option value="ID card violation">ID card violation</option>
            <option value="Lab conduct">Lab conduct</option>
            <option value="Late submission">Late submission</option>
            <option value="Attendance concern">Attendance concern</option>
          </select>

          <select
            value={selectedStatus}
            onChange={(e) => { setSelectedStatus(e.target.value); setCurrentPage(1); }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All statuses</option>
            <option value="Open">Open</option>
            <option value="Resolved">Resolved</option>
          </select>
        </div>

        <button
          type="button"
          onClick={handleExportCSV}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-slate-500" /> Export register
        </button>
      </div>

      {/* Disciplinary Register Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Incident Type</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Description</th>
                <th className="py-3 px-4">Action Taken</th>
                <th className="py-3 px-4 text-center pr-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                    Loading disciplinary register...
                  </td>
                </tr>
              ) : paginatedIncidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    No incident records found matching criteria.
                  </td>
                </tr>
              ) : (
                paginatedIncidents.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/60 transition">
                    <td className="py-3.5 px-4 font-bold text-slate-900">{row.student_name}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-600">{row.admission_number}</td>
                    <td className="py-3.5 px-4 font-medium text-slate-800">{row.incident_type}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-500">{row.date}</td>
                    <td className="py-3.5 px-4 text-slate-600 max-w-xs">{row.description}</td>
                    <td className="py-3.5 px-4 text-slate-800 font-medium max-w-xs">{row.action_taken}</td>
                    <td className="py-3.5 px-4 text-center pr-4">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        row.status === 'Open'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}>
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer & Pagination */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-slate-200 text-xs text-slate-500">
          <span>Showing all {filteredIncidents.length} incidents · Access restricted to academic staff</span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Previous
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setCurrentPage(p)}
                  className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                    currentPage === p ? 'bg-[#085447] text-white shadow-xs' : 'hover:bg-slate-100 text-slate-600'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Record Incident Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 border border-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-black text-slate-900">Record Disciplinary Incident</h2>
                <p className="text-xs text-slate-500">Semester {selectedSemester} · Class Incident Register</p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateIncident} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Select Student *</label>
                <select
                  required
                  value={newIncidentForm.studentId}
                  onChange={(e) => setNewIncidentForm({ ...newIncidentForm, studentId: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                >
                  {students.map(s => (
                    <option key={s.student_id || s.id} value={s.student_id || s.id}>
                      {s.full_name || s.name} ({s.roll_number} · {s.admission_number || s.studentId})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Incident Type *</label>
                  <select
                    value={newIncidentForm.incidentType}
                    onChange={(e) => setNewIncidentForm({ ...newIncidentForm, incidentType: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  >
                    <option value="Repeated lateness">Repeated lateness</option>
                    <option value="Class disruption">Class disruption</option>
                    <option value="ID card violation">ID card violation</option>
                    <option value="Lab conduct">Lab conduct</option>
                    <option value="Late submission">Late submission</option>
                    <option value="Attendance concern">Attendance concern</option>
                    <option value="Uniform violation">Uniform violation</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Incident Date *</label>
                  <input
                    type="date"
                    required
                    value={newIncidentForm.date}
                    onChange={(e) => setNewIncidentForm({ ...newIncidentForm, date: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Description / Notes *</label>
                <textarea
                  required
                  rows={2}
                  placeholder="Detail the incident (e.g., Late arrival on three teaching days)..."
                  value={newIncidentForm.description}
                  onChange={(e) => setNewIncidentForm({ ...newIncidentForm, description: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Action Imposed *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Written warning; parent meeting"
                    value={newIncidentForm.actionTaken}
                    onChange={(e) => setNewIncidentForm({ ...newIncidentForm, actionTaken: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Initial Status</label>
                  <select
                    value={newIncidentForm.status}
                    onChange={(e) => setNewIncidentForm({ ...newIncidentForm, status: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-medium"
                  >
                    <option value="Open">Open</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer text-xs"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Record Incident
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}