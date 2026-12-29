import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  GraduationCap,
  User,
  Mail,
  Phone,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Loader2,
  KeyRound,
  Calendar,
  ArrowRight,
  School,
  Sparkles,
  Building2,
} from 'lucide-react';
import { authService } from '../api/authService';
import chmmCampusBg from '../img/chmm.png';
import chmmLogo from '../img/logos.png';

export default function Register() {
  const navigate = useNavigate();

  const [activeRole, setActiveRole] = useState('STUDENT');

  const [formData, setFormData] = useState({
    full_name: '',
    email: '',
    phone: '',
    date_of_birth: '',
    class_join_code: '',
    department_code: '',
    academic_level: 'UG',
    password: '',
    confirm_password: '',
  });

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const redirectTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: name === 'class_join_code' ? value.toUpperCase().trim() : value,
    }));
    if (errorMessage) setErrorMessage('');
  };

  const handleRoleChange = (role) => {
    setActiveRole(role);
    setErrorMessage('');
    setSuccessMessage('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (formData.password !== formData.confirm_password) {
      setErrorMessage('Passwords do not match.');
      return;
    }
    if (formData.password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    setLoading(true);
    try {
      if (activeRole === 'STUDENT') {
        if (!formData.class_join_code.trim()) {
          setErrorMessage('Class Join Code is required for student registration.');
          setLoading(false);
          return;
        }
        await authService.registerStudent({
          full_name: formData.full_name.trim(),
          email: formData.email.trim().toLowerCase(),
          phone: formData.phone.trim(),
          date_of_birth: formData.date_of_birth || null,
          class_join_code: formData.class_join_code.trim().toUpperCase(),
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessMessage(
          'Registration submitted! Awaiting Class Teacher approval. Redirecting to login…'
        );
      } else if (activeRole === 'FACULTY') {
        if (!formData.department_code.trim()) {
          setErrorMessage(
            'Please enter the Department Verification Code provided by your HOD.'
          );
          setLoading(false);
          return;
        }
        const [firstName, ...rest] = formData.full_name.trim().split(/\s+/);
        await authService.registerTeacher({
          username: formData.email.trim().toLowerCase(),
          email: formData.email.trim().toLowerCase(),
          first_name: firstName || 'Faculty',
          last_name: rest.join(' '),
          phone_number: formData.phone.trim(),
          department_code: formData.department_code.trim().toUpperCase(),
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessMessage('Faculty registration submitted! Awaiting HOD approval. Redirecting…');
      } else if (activeRole === 'HOD') {
        const [firstName, ...rest] = formData.full_name.trim().split(/\s+/);
        await authService.registerHOD({
          username: formData.email.trim().toLowerCase(),
          email: formData.email.trim().toLowerCase(),
          first_name: firstName || 'HOD',
          last_name: rest.join(' '),
          phone_number: formData.phone.trim(),
          academic_level: formData.academic_level || 'UG',
          password: formData.password,
          confirm_password: formData.confirm_password,
        });
        setSuccessMessage(
          'HOD registration submitted! After Principal approval, your department will be assigned in Principal Departments. Redirecting…'
        );
      }

      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = setTimeout(() => navigate('/login'), 3500);
    } catch (err) {
      console.error('Registration failed:', err);
      const resData = err.response?.data;
      if (resData) {
        if (typeof resData === 'string') {
          setErrorMessage(resData);
        } else if (resData.detail) {
          setErrorMessage(resData.detail);
        } else {
          const firstKey = Object.keys(resData)[0];
          const val = resData[firstKey];
          setErrorMessage(
            `${firstKey.replace(/_/g, ' ')}: ${Array.isArray(val) ? val.join(' ') : val}`
          );
        }
      } else {
        setErrorMessage('Cannot reach server. Please check your network connection.');
      }
    } finally {
      setLoading(false);
    }
  };

  const inputCls =
    'w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm';

  return (
    <div className="flex flex-col lg:flex-row lg:h-screen lg:overflow-hidden min-h-screen bg-[#F8FAF9] selection:bg-[#0D5C46] selection:text-white">
      {/* Left Panel: CHMM College photo & logo */}
      <div className="relative lg:w-[42%] xl:w-[46%] lg:h-full overflow-hidden flex-shrink-0 h-36 sm:h-44 lg:h-auto">
        <img
          src={chmmCampusBg}
          alt="CHMM College Campus"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#06372f]/90 via-[#06372f]/40 to-black/25" />

        <div className="hidden lg:flex relative z-10 h-full flex-col justify-between p-10 xl:p-14 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-white/95 backdrop-blur-md border border-white/25 p-1 flex items-center justify-center shadow-lg overflow-hidden shrink-0">
              <img
                src={chmmLogo}
                alt="CHMM College Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <h2 className="text-lg font-bold tracking-tight leading-none">CHMM College</h2>
              <p className="text-[11px] text-emerald-200/90 font-medium mt-0.5">
                Academic administration
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <span className="inline-block px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200 bg-white/10 rounded-full border border-white/15">
              ONBOARDING &amp; ENROLLMENT
            </span>
            <h1 className="text-3xl xl:text-4xl font-black leading-[1.15] tracking-tight">
              Begin your journey
              <br />
              with CHMM College.
            </h1>
            <p className="text-xs text-emerald-100/80 leading-relaxed max-w-xs">
              Self-register into your academic cohort with your teacher&apos;s join code or
              institutional credentials.
            </p>
            <div className="pt-4 border-t border-white/20">
              <p className="text-[11px] text-emerald-200/70 font-medium">
                Connected families. Confident learners.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:hidden absolute bottom-3 left-4 flex items-center gap-2 z-10">
          <div className="w-7 h-7 rounded-full bg-white/95 backdrop-blur border border-white/25 p-0.5 flex items-center justify-center overflow-hidden shadow">
            <img
              src={chmmLogo}
              alt="CHMM College Logo"
              className="w-full h-full object-contain"
            />
          </div>
          <span className="text-sm font-bold text-white drop-shadow">CHMM College</span>
        </div>
      </div>

      {/* Right Panel: Registration form */}
      <div className="flex-1 lg:h-full lg:overflow-y-auto flex flex-col bg-[#F8FAF9]">
        <div className="flex-1 flex flex-col justify-center px-6 sm:px-10 lg:px-12 xl:px-16 py-7 lg:py-5">
          <div className="w-full max-w-lg mx-auto space-y-4">
            <div>
              <span className="text-[10px] font-bold text-[#0D5C46] tracking-widest uppercase">
                PORTAL REGISTRATION
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight mt-1 leading-tight">
                Create your account
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Select your role and complete the registration details.
              </p>
            </div>

            {/* Role Tabs */}
            <div className="relative z-10 grid grid-cols-3 gap-1 p-1 bg-slate-200/60 rounded-2xl">
              {[
                { role: 'STUDENT', label: 'Student', Icon: GraduationCap },
                { role: 'FACULTY', label: 'Faculty', Icon: School },
                { role: 'HOD', label: 'HOD', Icon: Building2 },
              ].map(({ role, label, Icon }) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => handleRoleChange(role)}
                  className={`py-1.5 px-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeRole === role
                      ? 'bg-white text-[#0D5C46] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs space-y-0.5">
                <div className="flex items-center gap-2 font-bold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Registration Submitted!</span>
                </div>
                <p className="leading-relaxed pl-6 text-[11px]">{successMessage}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              {activeRole === 'STUDENT' && (
                <div className="p-2.5 bg-emerald-50/70 border border-emerald-100 rounded-xl text-[11px] text-emerald-900 flex items-start gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#0D5C46] shrink-0 mt-0.5" />
                  <span>
                    Your <strong>email</strong> will be your permanent login username. Enter
                    your teacher&apos;s <strong>Class Join Code</strong> to link your cohort.
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    name="full_name"
                    required
                    placeholder="Enter your full name"
                    value={formData.full_name}
                    onChange={handleChange}
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {activeRole === 'STUDENT'
                      ? 'Email (becomes username)'
                      : 'Institutional Email'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="email"
                      name="email"
                      required
                      placeholder={
                        activeRole === 'STUDENT'
                          ? 'student@chmm.edu'
                          : activeRole === 'FACULTY'
                          ? 'faculty@chmm.edu'
                          : 'hod@chmm.edu'
                      }
                      value={formData.email}
                      onChange={handleChange}
                      className={inputCls}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="tel"
                      name="phone"
                      required
                      placeholder="Phone number"
                      value={formData.phone}
                      onChange={handleChange}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {activeRole === 'STUDENT' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Date of Birth
                    </label>
                    <div className="relative">
                      <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="date"
                        name="date_of_birth"
                        value={formData.date_of_birth}
                        onChange={handleChange}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                      <span>Class Join Code</span>
                      <span className="text-[10px] text-[#0D5C46] font-bold normal-case">
                        Ask Class Teacher
                      </span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#0D5C46] absolute left-3 top-2.5" />
                      <input
                        type="text"
                        name="class_join_code"
                        required
                        placeholder="e.g. BCA24-6ZKWC"
                        value={formData.class_join_code}
                        onChange={handleChange}
                        className="w-full pl-9 pr-3 py-2 bg-white border-2 border-[#0D5C46]/30 font-mono tracking-wider font-bold text-slate-900 rounded-xl text-xs outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeRole === 'FACULTY' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Department Verification Code</span>
                    <span className="text-[10px] text-slate-400 normal-case">
                      Provided by your HOD
                    </span>
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      name="department_code"
                      required
                      placeholder="e.g. BCA"
                      value={formData.department_code}
                      onChange={handleChange}
                      className={`${inputCls} font-semibold tracking-wider`}
                    />
                  </div>
                </div>
              )}

              {activeRole === 'HOD' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Academic Track *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { id: 'UG', label: 'UG (FYUGP)' },
                        { id: 'PG', label: 'PG (Postgraduate)' },
                      ].map((lvl) => (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({ ...prev, academic_level: lvl.id }))
                          }
                          className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                            formData.academic_level === lvl.id
                              ? 'bg-[#0D5C46] text-white border-[#0D5C46] shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-[#0D5C46]/40'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="p-2.5 bg-emerald-50/70 border border-emerald-100 rounded-xl text-[11px] text-emerald-900 flex items-start gap-2">
                    <Building2 className="w-3.5 h-3.5 text-[#0D5C46] shrink-0 mt-0.5" />
                    <span>
                      Your HOD registration ({formData.academic_level}) will appear in the{' '}
                      <strong>Principal&apos;s Pending Approvals</strong> queue. Once approved, the
                      Principal will assign a matching {formData.academic_level} department.
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      required
                      minLength={8}
                      placeholder="Min. 8 characters"
                      value={formData.password}
                      onChange={handleChange}
                      className={`${inputCls} pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      name="confirm_password"
                      required
                      minLength={8}
                      placeholder="Repeat password"
                      value={formData.confirm_password}
                      onChange={handleChange}
                      className={`${inputCls} pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute right-3 top-2 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-xl text-sm font-bold shadow-md shadow-[#0D5C46]/20 flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Register as{' '}
                    {activeRole === 'STUDENT'
                      ? 'Student'
                      : activeRole === 'FACULTY'
                      ? 'Faculty'
                      : 'HOD'}{' '}
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <p className="text-center text-xs text-slate-600">
              Already have an account?{' '}
              <Link to="/login" className="font-bold text-[#0D5C46] hover:underline">
                Sign in here
              </Link>
            </p>
          </div>
        </div>

        <div className="px-6 sm:px-10 lg:px-12 xl:px-16 py-4 border-t border-slate-200/60 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-400 gap-1 flex-shrink-0">
          <span>© 2026 CHMM College. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <Link to="#" className="hover:underline">
              Privacy policy
            </Link>
            <Link to="#" className="hover:underline">
              Terms of service
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}