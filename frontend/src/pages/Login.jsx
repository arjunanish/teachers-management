import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  GraduationCap,
  Lock,
  Mail,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldAlert,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { subjectTeacherService } from '../api/subjectTeacher';

export default function Login() {
  const navigate = useNavigate();
  const { login } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [accountStatusError, setAccountStatusError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) return;

    try {
      setLoading(true);
      setErrorMsg(null);
      setAccountStatusError(null);

      // Reset prior session role confirmation and mode on every fresh login
      sessionStorage.removeItem('role_choice_confirmed');
      localStorage.removeItem('teacher_active_mode');
      localStorage.removeItem('hod_active_mode');

      const user = await login(username.trim(), password);

      switch (user.role) {
        case 'HOD': {
          const hasFlag =
            Boolean(user.is_subject_teacher) ||
            Boolean(user.has_subject_teacher_access) ||
            Boolean(user.has_assigned_subjects) ||
            Boolean(user.is_second_language_department) ||
            (Array.isArray(user.assigned_subjects) && user.assigned_subjects.length > 0);

          if (hasFlag) {
            navigate('/hod/role-chooser', { replace: true });
            break;
          }

          try {
            const opts = await subjectTeacherService.getSubjectOptions();
            const subs = Array.isArray(opts?.subjects) ? opts.subjects : [];
            if (subs.length > 0) {
              navigate('/hod/role-chooser', { replace: true });
            } else {
              navigate('/hod/dashboard', { replace: true });
            }
          } catch {
            navigate('/hod/dashboard', { replace: true });
          }
          break;
        }
        case 'TEACHER':
          navigate('/teacher/role-chooser', { replace: true });
          break;
        case 'STUDENT':
          navigate('/student/dashboard', { replace: true });
          break;
        case 'ADMIN':
          navigate('/admin/portal', { replace: true });
          break;
        case 'PRINCIPAL':
          navigate('/principal/dashboard', { replace: true });
          break;
        default:
          navigate('/login', { replace: true });
      }
    } catch (err) {
      console.error('Login error:', err);

      if (!err.response) {
        setErrorMsg('Cannot reach server. Please check your network or backend URL.');
        return;
      }

      const detail = err.response?.data?.detail;
      const code = err.response?.data?.code;

      if (code === 'account_pending' || detail?.toLowerCase().includes('pending')) {
        setAccountStatusError({
          title: 'Account Pending Approval',
          message: detail || 'Your registration is awaiting Class Teacher approval.',
          type: 'pending',
        });
      } else if (
        code === 'account_rejected' ||
        detail?.toLowerCase().includes('rejected') ||
        detail?.toLowerCase().includes('declined')
      ) {
        setAccountStatusError({
          title: 'Registration Declined',
          message:
            detail || 'Your account application was declined. Contact the administrator.',
          type: 'rejected',
        });
      } else if (code === 'account_suspended' || detail?.toLowerCase().includes('suspended')) {
        setAccountStatusError({
          title: 'Account Suspended',
          message:
            detail || 'Your account has been suspended. Contact the college administration.',
          type: 'suspended',
        });
      } else {
        setErrorMsg(detail || 'Invalid username or password. Please verify your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    /* Outer: exact viewport, no scroll on desktop; stack on mobile */
    <div className="flex flex-col lg:flex-row lg:h-screen lg:overflow-hidden min-h-screen bg-[#F8FAF9] selection:bg-[#0D5C46] selection:text-white">
      {/* ── LEFT PANEL: Campus photo with subtle gradient overlay ── */}
      <div
        className="relative lg:w-1/2 lg:h-full overflow-hidden
                      /* Mobile: compact banner */
                      h-36 sm:h-44 lg:h-auto flex-shrink-0"
      >
        {/* Campus photo — always crisp & visible */}
        <img
          src="/chmm_campus.jpg"
          alt="CHMM College Campus"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        {/* Subtle overlay: only darkens bottom/edges; keeps building visible in the middle */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#06372f]/90 via-[#06372f]/40 to-black/25" />

        {/* Panel content — hidden on the mobile banner strip (too small) */}
        <div className="hidden lg:flex relative z-10 h-full flex-col justify-between p-10 xl:p-14 text-white">
          {/* Top: Logo badge */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md border border-white/25 flex items-center justify-center shadow-lg">
              <GraduationCap className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <h2 className="text-lg font-bold tracking-tight leading-none">CHMM College</h2>
              <p className="text-[11px] text-emerald-200/90 font-medium mt-0.5">
                Academic administration
              </p>
            </div>
          </div>

          {/* Bottom: single headline + tagline */}
          <div className="space-y-3">
            <span className="inline-block px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200 bg-white/10 rounded-full border border-white/15">
              ACADEMIC PORTAL
            </span>
            <h1 className="text-3xl xl:text-4xl font-black leading-[1.15] tracking-tight">
              Together, for
              <br />a brighter future.
            </h1>
            <p className="text-xs text-emerald-100/80 leading-relaxed max-w-xs">
              A closer connection to academic excellence — follow progress, celebrate milestones, and
              stay aligned with mentorship.
            </p>
            <div className="pt-4 border-t border-white/20">
              <p className="text-[11px] text-emerald-200/70 font-medium">
                Connected families. Confident learners.
              </p>
            </div>
          </div>
        </div>

        {/* Mobile mini-logo shown on the banner */}
        <div className="lg:hidden absolute bottom-3 left-4 flex items-center gap-2 z-10">
          <div className="w-7 h-7 rounded-xl bg-white/20 backdrop-blur border border-white/25 flex items-center justify-center">
            <GraduationCap className="w-4 h-4 text-white stroke-[2.2]" />
          </div>
          <span className="text-sm font-bold text-white drop-shadow">CHMM College</span>
        </div>
      </div>

      {/* ── RIGHT PANEL: Login form — scrollable if needed, but fits on desktop ── */}
      <div className="flex-1 lg:h-full lg:overflow-y-auto flex flex-col bg-[#F8FAF9]">
        {/* Vertically centered form wrapper */}
        <div className="flex-1 flex flex-col justify-center px-6 sm:px-10 lg:px-14 xl:px-20 py-8 lg:py-6">
          <div className="w-full max-w-sm mx-auto space-y-5">
            {/* Heading */}
            <div>
              <span className="text-[10px] font-bold text-[#0D5C46] tracking-widest uppercase">
                WELCOME TO CHMM
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight mt-1 leading-tight">
                Your child&apos;s journey.
                <br />
                All in one place.
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Sign in to your account to stay connected.
              </p>
            </div>

            {/* Status / error banners */}
            {accountStatusError ? (
              <div
                className={`p-3 rounded-xl border text-xs space-y-1 ${
                  accountStatusError.type === 'pending'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {accountStatusError.type === 'pending' ? (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{accountStatusError.title}</span>
                </div>
                <p className="text-[11px] leading-relaxed pl-6">{accountStatusError.message}</p>
              </div>
            ) : errorMsg ? (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-3">
              {/* Email / username */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email, phone number, or username
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="name@chmm.edu, phone number, or username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-9 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-2 text-slate-400 hover:text-slate-600 transition"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Remember me + Forgot */}
              <div className="flex items-center justify-between text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 accent-[#0D5C46]"
                  />
                  <span>Remember me</span>
                </label>
                <Link
                  to="/forgot-password"
                  className="font-semibold text-[#0D5C46] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>

              {/* Submit */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-xl text-sm font-bold shadow-md shadow-[#0D5C46]/20 flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Login <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            {/* Links */}
            <div className="space-y-1.5 text-center text-xs">
              <p className="text-slate-500">
                Having trouble signing in?{' '}
                <a
                  href="mailto:support@chmm.edu"
                  className="font-semibold text-[#0D5C46] hover:underline"
                >
                  Contact support
                </a>
              </p>
              <p className="text-slate-600">
                Don&apos;t have an account?{' '}
                <Link to="/register" className="font-bold text-[#0D5C46] hover:underline">
                  Register here
                </Link>
              </p>
            </div>

            {/* Security notice */}
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <Lock className="w-3 h-3 shrink-0" />
              <span>Your academic information, kept secure.</span>
            </div>
          </div>
        </div>

        {/* Footer — pinned at the bottom of the right column */}
        <div className="px-6 sm:px-10 lg:px-14 xl:px-20 py-4 border-t border-slate-200/60 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-400 gap-1 flex-shrink-0">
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