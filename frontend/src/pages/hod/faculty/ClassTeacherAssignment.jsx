import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Calendar, 
  Download, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  X, 
  Check, 
  UserCheck
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';

export default function ClassTeacherAssignment() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  
  // Real Backend Data States
  const [facultyList, setFacultyList] = useState([]);
  const [classes, setClasses] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [assignments, setAssignments] = useState([]);

  // Active Filters
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL');

  // Modal State for Assigning / Changing Teacher
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedClass, setSelectedClass] = useState(null);
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // 1. യഥാർത്ഥ എപിഐകൾ മാത്രം വിളിച്ച് ഡാറ്റ ലോഡ് ചെയ്യുന്നു
  const loadData = async () => {
    try {
      setLoading(true);
      setErrorMsg('');

      // hodService.getFacultyProfiles() അല്ലെങ്കിൽ നിലവിലുള്ള /faculty/hod/teachers/ വഴിയും ഡാറ്റ എടുക്കാൻ സുരക്ഷിതമായ കോൾ
      const [facRes, classesRes, yearsRes, assignRes] = await Promise.all([
        hodService.getFacultyProfiles().catch(() => 
          apiClient.get('/faculty/hod/teachers/').catch(() => 
            apiClient.get('/faculty/profiles/').catch(() => ({ data: [] }))
          )
        ),
        hodService.getClasses().catch(() => 
          apiClient.get('/academics/classes/').catch(() => ({ data: [] }))
        ),
        apiClient.get('/academics/academic-years/').catch(() => ({ data: [] })),
        apiClient.get('/faculty/class-teacher-assignments/').catch(() => ({ data: [] }))
      ]);

      // ഫാക്കൽറ്റി ഡാറ്റ എക്സ്ട്രാക്റ്റ് ചെയ്യുന്നു
      const rawFaculty = facRes?.data || facRes;
      const fList = Array.isArray(rawFaculty) ? rawFaculty : rawFaculty?.results || rawFaculty?.faculty || [];
      setFacultyList(fList);

      // അക്കാദമിക് വർഷങ്ങൾ
      const rawYears = yearsRes?.data || yearsRes;
      const yList = Array.isArray(rawYears) ? rawYears : rawYears?.results || [];
      setAcademicYears(yList);
      if (yList.length > 0 && !selectedYear) {
        setSelectedYear(yList[0].name || String(yList[0]));
      }

      // ക്ലാസുകൾ
      const rawClasses = classesRes?.data || classesRes;
      const cList = Array.isArray(rawClasses) ? rawClasses : rawClasses?.results || [];
      setClasses(cList);

      // അസൈൻമെന്റുകൾ
      const rawAssign = assignRes?.data || assignRes;
      const aList = Array.isArray(rawAssign) ? rawAssign : rawAssign?.results || [];
      setAssignments(aList);

    } catch (err) {
      console.error('Failed to load assignment data:', err);
      setErrorMsg('Failed to load academic records from server. Please check backend connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // 2. ബാക്ക്എൻഡിലെ ക്ലാസുകളും അസൈൻമെന്റുകളും മാപ്പ് ചെയ്യുന്നു
  const mappedBatches = useMemo(() => {
    return classes.map(cls => {
      // ഈ ക്ലാസ്സിന് നിലവിൽ ടീച്ചർ ഉണ്ടോ എന്ന് പരിശോധിക്കുന്നു
      const match = assignments.find(a => String(a.academic_class) === String(cls.id) || String(a.academic_class_id) === String(cls.id));
      
      let assignedTeacher = null;
      if (match) {
        const facId = match.faculty_id || match.faculty;
        const facObj = facultyList.find(f => String(f.id || f.user_id) === String(facId));
        const teacherName = match.faculty_name || facObj?.full_name || facObj?.name || 'Assigned Teacher';
        const initials = teacherName.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase();

        assignedTeacher = {
          id: facId,
          name: teacherName,
          initials: initials || 'TR',
          designation: match.designation || facObj?.designation || 'Teacher'
        };
      }

      const isAssigned = !!assignedTeacher;

      return {
        id: cls.id,
        name: cls.name || `${cls.course_name || 'BCA'} - Year ${cls.year_number || '1'}`,
        subtext: `${cls.academic_year_name || selectedYear || ''} · ${cls.student_count || 0} students`,
        student_count: cls.student_count || 0,
        assigned_teacher: assignedTeacher,
        status: isAssigned ? 'Assigned' : 'Unassigned',
        status_subtext: isAssigned ? (match.assigned_date || 'Active assignment') : 'Needs assignment',
        academic_year_name: cls.academic_year_name || selectedYear
      };
    });
  }, [classes, assignments, facultyList, selectedYear]);

  // ഫിൽട്ടർ ചെയ്ത ബാച്ചുകൾ
  const filteredBatches = useMemo(() => {
    return mappedBatches.filter(b => {
      if (selectedStatusFilter === 'ASSIGNED') return b.status === 'Assigned';
      if (selectedStatusFilter === 'UNASSIGNED') return b.status === 'Unassigned';
      return true;
    });
  }, [mappedBatches, selectedStatusFilter]);

  // ബാഡ്ജ് മെട്രിക്സ്
  const badgeMetrics = useMemo(() => {
    const total = mappedBatches.length;
    const assigned = mappedBatches.filter(b => b.status === 'Assigned').length;
    const unassigned = total - assigned;
    return `${total} classes · ${assigned} assigned · ${unassigned} unassigned`;
  }, [mappedBatches]);

  // മോഡൽ തുറക്കുമ്പോൾ
  const handleOpenAssignModal = (batch) => {
    setSelectedClass(batch);
    if (batch.assigned_teacher) {
      setSelectedFacultyId(String(batch.assigned_teacher.id));
    } else if (facultyList.length > 0) {
      // user_id ഉണ്ടെങ്കിൽ അത്, അല്ലെങ്കിൽ id
      const firstFac = facultyList[0];
      setSelectedFacultyId(String(firstFac.user_id || firstFac.id));
    }
    setModalOpen(true);
  };

  // അസൈൻമെന്റ് സേവ് ചെയ്യുന്നു
  const handleSaveAssignment = async (e) => {
    e.preventDefault();
    if (!selectedFacultyId || !selectedClass) return;

    try {
      setSubmitting(true);
      
      const payload = {
        academic_class_id: selectedClass.id,
        faculty_id: selectedFacultyId
      };

      const res = await apiClient.post('/faculty/class-teacher-assignments/', payload);
      
      const chosenTeacher = facultyList.find(f => String(f.id || f.user_id) === String(selectedFacultyId));
      const teacherName = chosenTeacher?.full_name || chosenTeacher?.name || 'Teacher';

      setToastMsg(`Successfully assigned ${teacherName} as Class Teacher for ${selectedClass.name}.`);
      setTimeout(() => setToastMsg(''), 4500);
      
      setModalOpen(false);
      loadData(); // പുതിയ ഡാറ്റ റീഫ്രഷ് ചെയ്യുന്നു
    } catch (err) {
      alert('Failed to save assignment: ' + (err?.response?.data?.detail || err.message));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] space-y-3 font-sans">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <p className="text-xs font-bold text-slate-500">Loading academic classes & faculty from server...</p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 animate-fadeIn pb-12 font-sans text-slate-800">
      
      {/* Top Header */}
      <div>
        <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-1">
          FACULTY & WORKLOAD
        </p>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">Faculty Management</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage faculty profiles, academic responsibilities, subjects, departments, and faculty information from one place.
        </p>
      </div>

      {/* Sub Navigation Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold text-slate-500">
        <button onClick={() => navigate('/hod/faculty')} className="pb-3 hover:text-slate-800 transition cursor-pointer">
          Overview
        </button>
        <button onClick={() => navigate('/hod/faculty/profiles')} className="pb-3 hover:text-slate-800 transition cursor-pointer">
          Teacher Profiles
        </button>
        <button onClick={() => navigate('/hod/faculty/workload')} className="pb-3 hover:text-slate-800 transition cursor-pointer">
          Workload
        </button>
        <button onClick={() => navigate('/hod/faculty/subject-allocation')} className="pb-3 hover:text-slate-800 transition cursor-pointer">
          Subject Allocation
        </button>
        <button className="pb-3 border-b-2 border-[#085447] text-[#085447] font-black cursor-pointer">
          Class Teacher Assignment
        </button>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Container Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs space-y-6">
        
        {/* Card Header & Badge */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
              FACULTY MANAGEMENT
            </p>
            <h2 className="text-lg font-black text-slate-900 tracking-tight mt-0.5">
              Class Teacher Assignment
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign a class teacher for each student batch and review current faculty assignments by academic year and department.
            </p>
          </div>

          <span className="px-3 py-1 rounded-full text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200/60 self-start sm:self-auto">
            {badgeMetrics}
          </span>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Academic Year Dropdown */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="bg-transparent outline-none cursor-pointer"
              >
                {academicYears.length === 0 ? (
                  <option value="">No years found</option>
                ) : (
                  academicYears.map(y => (
                    <option key={y.id || y.name} value={y.name || y}>
                      {y.name || y}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Department */}
            <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              BCA Department
            </div>

            {/* Status Filter */}
            <select
              value={selectedStatusFilter}
              onChange={(e) => setSelectedStatusFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="ALL">All assignments</option>
              <option value="ASSIGNED">Assigned Only</option>
              <option value="UNASSIGNED">Unassigned Only</option>
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="border border-slate-100 rounded-xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Batch / Class</th>
                <th className="py-3 px-4 text-center">Student count</th>
                <th className="py-3 px-4">Assigned teacher</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredBatches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400 font-medium">
                    No active classes found for this academic period. Add classes in the College Basket first.
                  </td>
                </tr>
              ) : (
                filteredBatches.map((b) => {
                  const isAssigned = b.status === 'Assigned';

                  return (
                    <tr key={b.id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-slate-900 text-[13px]">{b.name}</p>
                        <p className="text-[11px] text-slate-400 font-normal">{b.subtext}</p>
                      </td>

                      <td className="py-3.5 px-4 text-center font-bold text-slate-900 text-sm">
                        {b.student_count}
                      </td>

                      <td className="py-3.5 px-4">
                        {isAssigned && b.assigned_teacher ? (
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-800 font-black text-xs flex items-center justify-center shrink-0">
                              {b.assigned_teacher.initials}
                            </div>
                            <div>
                              <p className="font-bold text-slate-900 text-xs leading-tight">
                                {b.assigned_teacher.name}
                              </p>
                              <p className="text-[10.5px] text-slate-400 leading-tight mt-0.5">
                                {b.assigned_teacher.designation}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <p className="font-bold text-slate-700 text-xs">Unassigned</p>
                            <p className="text-[10.5px] text-slate-400">No class teacher assigned</p>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          isAssigned 
                            ? 'bg-teal-50 text-teal-800 border border-teal-200/70' 
                            : 'bg-amber-50 text-amber-800 border border-amber-200/70'
                        }`}>
                          {b.status}
                        </span>
                        <p className="text-[10px] text-slate-400 mt-1 font-normal">
                          {b.status_subtext}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 text-right pr-4">
                        <button
                          onClick={() => handleOpenAssignModal(b)}
                          className="px-3.5 py-1.5 bg-[#0d9488] hover:bg-[#0f766e] text-white font-bold rounded-lg text-xs transition shadow-2xs cursor-pointer"
                        >
                          {isAssigned ? 'Change teacher' : 'Assign teacher'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

      </div>

      {/* Assign Modal */}
      {modalOpen && selectedClass && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {selectedClass.assigned_teacher ? 'Change Class Teacher' : 'Assign Class Teacher'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">{selectedClass.name}</p>
              </div>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignment} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1.5">
                  Select Department Faculty Member *
                </label>
                <select
                  required
                  value={selectedFacultyId}
                  onChange={(e) => setSelectedFacultyId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#085447] font-semibold text-slate-800 cursor-pointer"
                >
                  {facultyList.length === 0 ? (
                    <option value="">No teachers found in department</option>
                  ) : (
                    facultyList.map(f => {
                      const id = f.id || f.user_id;
                      const name = f.full_name || f.name || f.username;
                      const desig = f.designation || 'Teacher';
                      return (
                        <option key={id} value={id}>
                          {name} ({desig})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              <div className="p-3 bg-teal-50 border border-teal-100 rounded-xl text-[11px] text-teal-800">
                <span className="font-bold block mb-0.5">Class Teacher Role:</span>
                Once saved, this teacher will automatically receive Class Teacher access and student cohort privileges upon logging in.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-[#085447] hover:bg-[#064237] text-white font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Confirm Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}