import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { 
  GraduationCap, 
  User, 
  BookOpen, 
  ArrowLeft, 
  ArrowRight, 
  CheckCircle2, 
  Loader2, 
  AlertCircle,
  Key
} from 'lucide-react';
import { authService } from '../api/authService';

export default function Register() {
  const [selectedRole, setSelectedRole] = useState(null); // 'HOD', 'TEACHER', 'STUDENT'
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [successInfo, setSuccessInfo] = useState(null);

  // Common Form Fields
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    first_name: '',
    last_name: '',
    phone_number: '',
    password: '',
    confirm_password: '',
    // Teacher Fields
    department_code: '',
    qualification: '',
    specialization: '',
    // Student Fields
    academic_class_id: 1,
    admission_number: '',
    register_number: '',
    roll_number: '',
    date_of_birth: '',
    emergency_contact: '',
  });

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);

    const enteredCode = formData.department_code.trim().toUpperCase();

    // Extracts leading letters regardless of format:
    // "BCA232"  -> "BCA"
    // "BCA-232" -> "BCA"
    // "BCA_2026"-> "BCA"
    // "BCA 99"  -> "BCA"
    const match = enteredCode.match(/^[A-Z]+/i);
    const department_code = match ? match[0].toUpperCase() : enteredCode;

    if (formData.password !== formData.confirm_password) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    try {
      setLoading(true);

      if (selectedRole === 'HOD') {
        await authService.registerHOD({
          username: formData.username.trim(),
          email: formData.email.trim(),
          first_name: formData.first_name.trim(),
          last_name: formData.last_name.trim(),
          phone_number: formData.phone_number.trim(),
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessInfo({
          title: 'HOD Registration Submitted',
          message: 'Your registration is awaiting approval and department assignment from the College Principal.',
        });
      } else if (selectedRole === 'TEACHER') {
        if (!enteredCode) {
          setErrorMsg('Please enter the Department Verification Code provided by your HOD.');
          setLoading(false);
          return;
        }

        await authService.registerTeacher({
          username: formData.username.trim(),
          email: formData.email.trim(),
          first_name: formData.first_name.trim(),
          last_name: formData.last_name.trim(),
          phone_number: formData.phone_number.trim(),
          department_code: department_code, // Always transmits valid "BCA" to Django
          qualification: formData.qualification.trim(),
          specialization: formData.specialization.trim(),
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessInfo({
          title: 'Teacher Registration Submitted',
          message: `Your registration with verification code "${enteredCode}" was submitted and is awaiting approval from your Head of Department (HOD).`,
        });
      } else if (selectedRole === 'STUDENT') {
        if (!enteredCode) {
          setErrorMsg('Please enter your department code.');
          setLoading(false);
          return;
        }

        await authService.registerStudent({
          username: formData.username.trim(),
          email: formData.email.trim(),
          first_name: formData.first_name.trim(),
          last_name: formData.last_name.trim(),
          phone_number: formData.phone_number.trim(),
          department_code: department_code,
          academic_class_id: parseInt(formData.academic_class_id, 10),
          admission_number: formData.admission_number.trim().toUpperCase(),
          register_number: formData.register_number.trim().toUpperCase(),
          roll_number: formData.roll_number.trim().toUpperCase(),
          date_of_birth: formData.date_of_birth || null,
          emergency_contact: formData.emergency_contact.trim(),
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessInfo({
          title: 'Student Registration Submitted',
          message: 'Your admission record is awaiting verification and approval from faculty advisors.',
        });
      }
    } catch (err) {
      console.error('Registration failed:', err);
      const data = err.response?.data;
      if (typeof data === 'object' && data !== null) {
        const errorEntries = Object.entries(data).map(([field, msgs]) => {
          const fieldName = field.replace(/_/g, ' ');
          const message = Array.isArray(msgs) ? msgs.join(', ') : msgs;
          return `${fieldName}: ${message}`;
        });
        setErrorMsg(errorEntries.join(' | '));
      } else {
        setErrorMsg(err.response?.data?.detail || 'Registration failed. Please check the entered information.');
      }
    } finally {
      setLoading(false);
    }
  };

  // Success Confirmation Screen
  if (successInfo) {
    return (
      <div className="min-h-screen w-screen bg-[#f3f6f5] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl p-8 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.03)] text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6 stroke-[2]" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">{successInfo.title}</h2>
          <p className="text-xs text-slate-500 leading-relaxed">{successInfo.message}</p>
          <div className="pt-2">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-bold transition shadow-sm"
            >
              Return to Login <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 1. Role Selection Screen
  if (!selectedRole) {
    return (
      <div className="min-h-screen w-screen bg-[#f3f6f5] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl p-7 sm:p-9 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.03)] space-y-6">
          <div className="text-center space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Create Account</h1>
            <p className="text-xs text-slate-400 font-medium">Select your portal membership role</p>
          </div>

          <div className="space-y-3">
            <button
              onClick={() => setSelectedRole('STUDENT')}
              className="w-full p-4 rounded-2xl border border-slate-200 hover:border-teal-700 hover:bg-teal-50/30 flex items-center justify-between text-left transition group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">Student Portal</h3>
                  <p className="text-[10px] text-slate-400">Enrolled student registration</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-teal-700 transition" />
            </button>

            <button
              onClick={() => setSelectedRole('TEACHER')}
              className="w-full p-4 rounded-2xl border border-slate-200 hover:border-teal-700 hover:bg-teal-50/30 flex items-center justify-between text-left transition group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center group-hover:scale-105 transition">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">Faculty / Teacher</h3>
                  <p className="text-[10px] text-slate-400">Requires HOD Department Code</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-teal-700 transition" />
            </button>

            <button
              onClick={() => setSelectedRole('HOD')}
              className="w-full p-4 rounded-2xl border border-slate-200 hover:border-teal-700 hover:bg-teal-50/30 flex items-center justify-between text-left transition group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center group-hover:scale-105 transition">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">Head of Department (HOD)</h3>
                  <p className="text-[10px] text-slate-400">Principal assigns department upon approval</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-teal-700 transition" />
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 text-center text-xs text-slate-500 font-medium">
            Already registered?{' '}
            <Link to="/login" className="text-teal-700 font-bold hover:underline">
              Log in
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 2. Role-Specific Registration Form
  return (
    <div className="min-h-screen w-screen bg-[#f3f6f5] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.03)] space-y-5">
        
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <button
            onClick={() => setSelectedRole(null)}
            className="flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {selectedRole} Registration
          </span>
        </div>

        {errorMsg && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-medium flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">First Name</label>
              <input
                type="text"
                name="first_name"
                required
                value={formData.first_name}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Last Name</label>
              <input
                type="text"
                name="last_name"
                value={formData.last_name}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Username</label>
              <input
                type="text"
                name="username"
                required
                value={formData.username}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                name="email"
                required
                value={formData.email}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">Phone Number</label>
            <input
              type="text"
              name="phone_number"
              value={formData.phone_number}
              onChange={handleChange}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
            />
          </div>

          {/* Teacher Specific Fields */}
          {selectedRole === 'TEACHER' && (
            <div className="space-y-3 pt-1 border-t border-slate-100">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    Department Verification Code
                  </label>
                  <span className="text-[10px] font-semibold text-teal-700">Obtained from your HOD</span>
                </div>
                <div className="relative">
                  <Key className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    name="department_code"
                    required
                    placeholder="e.g. BCA or BCA-2026"
                    value={formData.department_code}
                    onChange={(e) => setFormData({ ...formData, department_code: e.target.value.toUpperCase() })}
                    className="w-full pl-8.5 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono font-bold uppercase tracking-wider text-teal-900"
                  />
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Enter the exact verification code issued by your Head of Department to route your registration to their approval center.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Qualification</label>
                  <input
                    type="text"
                    name="qualification"
                    placeholder="e.g. MCA, M.Tech"
                    value={formData.qualification}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Specialization</label>
                  <input
                    type="text"
                    name="specialization"
                    placeholder="e.g. AI, Cloud, Networks"
                    value={formData.specialization}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Student Specific Fields */}
          {selectedRole === 'STUDENT' && (
            <div className="space-y-3 pt-1 border-t border-slate-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Dept Code</label>
                  <input
                    type="text"
                    name="department_code"
                    required
                    placeholder="e.g. BCA"
                    value={formData.department_code}
                    onChange={(e) => setFormData({ ...formData, department_code: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none uppercase font-bold text-teal-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Class ID</label>
                  <input
                    type="number"
                    name="academic_class_id"
                    required
                    value={formData.academic_class_id}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Admission No</label>
                  <input
                    type="text"
                    name="admission_number"
                    required
                    placeholder="ADM-101"
                    value={formData.admission_number}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none uppercase font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Register No</label>
                  <input
                    type="text"
                    name="register_number"
                    required
                    placeholder="REG-2026"
                    value={formData.register_number}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none uppercase font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Roll No</label>
                  <input
                    type="text"
                    name="roll_number"
                    required
                    placeholder="12"
                    value={formData.roll_number}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none font-semibold"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Password Credentials */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                name="password"
                required
                minLength={8}
                value={formData.password}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Confirm Password</label>
              <input
                type="password"
                name="confirm_password"
                required
                minLength={8}
                value={formData.confirm_password}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-bold transition shadow-sm disabled:opacity-50 flex items-center justify-center gap-2 mt-4"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Submit Registration'}
          </button>
        </form>

      </div>
    </div>
  );
}