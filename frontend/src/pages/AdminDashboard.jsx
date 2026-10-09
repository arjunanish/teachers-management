import React, { useState, useEffect } from 'react';
import { Building2, Users, BookOpen, UserPlus, Upload, Plus, X } from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import apiClient from '../api/client';

export default function AdminDashboard() {
  const [courses, setCourses] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [classes, setClasses] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);
  const [students, setStudents] = useState([]);

  // Modal Dialog states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);

  // Form states for Cohort creation
  const [courseId, setCourseId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [yearNumber, setYearNumber] = useState(1);

  // Bulk CSV state
  const [csvFile, setCsvFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState(null);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    try {
      const [coursesRes, yearsRes, classesRes] = await Promise.all([
        apiClient.get('/academics/courses/'),
        apiClient.get('/academics/academic-years/'),
        apiClient.get('/academics/classes/'),
      ]);
      setCourses(coursesRes.data.results || coursesRes.data);
      setAcademicYears(yearsRes.data.results || yearsRes.data);
      setClasses(classesRes.data.results || classesRes.data);
    } catch (err) {
      console.error('Failed to load admin metadata', err);
    }
  };

  const handleSelectClass = async (cls) => {
    setSelectedClass(cls);
    try {
      const res = await apiClient.get(`/students/enrollments/?academic_class=${cls.id}`);
      setStudents(res.data.results || res.data);
    } catch (err) {
      console.error('Failed to fetch class students', err);
    }
  };

  const handleCreateClass = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        course: parseInt(courseId, 10),
        academic_year: parseInt(academicYearId, 10),
        year_number: parseInt(yearNumber, 10),
      };
      await apiClient.post('/academics/classes/', payload);
      setIsModalOpen(false);
      setCourseId('');
      setAcademicYearId('');
      fetchInitialData();
    } catch (err) {
      console.error('Class creation failed:', err);
      alert(err.response?.data?.detail || 'Failed to create academic cohort.');
    }
  };

  const handleCsvSubmit = async (e) => {
    e.preventDefault();
    if (!csvFile || !selectedClass) return;

    setUploading(true);
    setUploadMessage(null);

    const formData = new FormData();
    formData.append('file', csvFile);
    formData.append('academic_class_id', selectedClass.id);

    try {
      const res = await apiClient.post('/students/students/bulk-upload/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setUploadMessage({ type: 'success', text: res.data.message || 'Students imported successfully!' });
      setCsvFile(null);
      handleSelectClass(selectedClass);
    } catch (err) {
      console.error('CSV upload error:', err);
      setUploadMessage({
        type: 'error',
        text: err.response?.data?.error || err.response?.data?.detail || 'CSV upload failed.',
      });
    } finally {
      setUploading(false);
    }
  };

  return (
    <DashboardLayout title="Institutional System Administration">
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
            <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs uppercase font-bold text-slate-400">Total Courses</p>
              <h3 className="text-2xl font-black text-slate-800">{courses.length}</h3>
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
            <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs uppercase font-bold text-slate-400">Academic Cohorts</p>
              <h3 className="text-2xl font-black text-slate-800">{classes.length}</h3>
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
            <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs uppercase font-bold text-slate-400">Academic Cycles</p>
              <h3 className="text-2xl font-black text-slate-800">{academicYears.length}</h3>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-sm">Academic Cohorts</h4>
              <button
                onClick={() => setIsModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-600 rounded-xl text-xs font-bold hover:bg-indigo-100 transition"
              >
                <Plus className="w-3.5 h-3.5" /> New Cohort
              </button>
            </div>

            <div className="space-y-2">
              {classes.map((cls) => (
                <button
                  key={cls.id}
                  onClick={() => handleSelectClass(cls)}
                  className={`w-full text-left p-3.5 rounded-xl border text-sm transition-all ${
                    selectedClass?.id === cls.id
                      ? 'border-indigo-600 bg-indigo-50/50 shadow-sm text-indigo-900 font-semibold'
                      : 'border-slate-100 hover:border-slate-300 text-slate-700'
                  }`}
                >
                  <p className="font-bold">{cls.name || `${cls.course?.code || ''} Year ${cls.year_number}`}</p>
                  <p className="text-xs text-slate-400 mt-0.5">Year Level: {cls.year_number}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b pb-4">
              <div>
                <h4 className="font-bold text-slate-900 text-sm">
                  {selectedClass ? `${selectedClass.name} — Student Enrolments` : 'Select a Class Cohort'}
                </h4>
                <p className="text-xs text-slate-400">Manage enrolled students or import via CSV</p>
              </div>

              {selectedClass && (
                <button
                  onClick={() => setIsCsvModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-xl text-xs font-bold hover:bg-emerald-100 transition"
                >
                  <Upload className="w-3.5 h-3.5" /> Bulk CSV Upload
                </button>
              )}
            </div>

            {selectedClass ? (
              students.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-600">
                    <thead className="bg-slate-50 text-slate-400 text-xs uppercase font-semibold">
                      <tr>
                        <th className="px-4 py-2">Roll No</th>
                        <th className="px-4 py-2">Student Name</th>
                        <th className="px-4 py-2">Register No</th>
                        <th className="px-4 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {students.map((enrollment) => (
                        <tr key={enrollment.id} className="hover:bg-slate-50/50">
                          <td className="px-4 py-2.5 font-bold text-indigo-600">
                            {enrollment.roll_number || 'N/A'}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-800">
                            {enrollment.student?.user?.first_name} {enrollment.student?.user?.last_name || ''}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-500">
                            {enrollment.student?.register_number}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 text-xs rounded-full bg-emerald-50 text-emerald-600 font-semibold border border-emerald-200">
                              Active
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-16 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
                  <Users className="w-8 h-8 text-slate-300" />
                  No students enrolled in this cohort yet. Use Bulk CSV Upload.
                </div>
              )
            ) : (
              <div className="py-16 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
                <Users className="w-8 h-8 text-slate-300" />
                Select a class cohort to populate the student roster table.
              </div>
            )}
          </div>
        </div>

        {/* Modal 1: Create Academic Cohort */}
        {isModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <h4 className="font-bold text-slate-900">Create Academic Cohort</h4>
                <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateClass} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Course</label>
                  <select
                    required
                    value={courseId}
                    onChange={(e) => setCourseId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
                  >
                    <option value="">Select Course...</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} - {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Academic Year</label>
                  <select
                    required
                    value={academicYearId}
                    onChange={(e) => setAcademicYearId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
                  >
                    <option value="">Select Academic Year...</option>
                    {academicYears.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.name} {y.is_current ? '(Current)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Year Level</label>
                  <select
                    value={yearNumber}
                    onChange={(e) => setYearNumber(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
                  >
                    <option value={1}>1st Year</option>
                    <option value={2}>2nd Year</option>
                    <option value={3}>3rd Year</option>
                    <option value={4}>4th Year</option>
                  </select>
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 border rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-md shadow-indigo-200"
                  >
                    Save Cohort
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal 2: Bulk CSV Upload */}
        {isCsvModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <h4 className="font-bold text-slate-900">Bulk Enroll Students (CSV)</h4>
                <button
                  onClick={() => {
                    setIsCsvModalOpen(false);
                    setUploadMessage(null);
                  }}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="text-[11px] text-slate-500 bg-slate-50 p-3 rounded-lg border font-mono leading-relaxed">
                Required headers:<br />
                <span className="text-indigo-600 font-semibold">
                  username,first_name,last_name,email,admission_no,register_no,roll_no,dob
                </span>
              </div>

              {uploadMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    uploadMessage.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {uploadMessage.text}
                </div>
              )}

              <form onSubmit={handleCsvSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 uppercase mb-1.5">Select CSV File</label>
                  <input
                    type="file"
                    accept=".csv"
                    required
                    onChange={(e) => setCsvFile(e.target.files[0])}
                    className="w-full text-xs text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCsvModalOpen(false);
                      setUploadMessage(null);
                    }}
                    className="px-4 py-2 border rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-md shadow-indigo-200 disabled:opacity-50"
                  >
                    {uploading ? 'Processing...' : 'Upload & Enroll'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
