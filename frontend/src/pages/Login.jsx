import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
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
import chmmCampusBg from '../img/chmm.png';
import chmmLogo from '../img/logos.png';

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

      sessionStorage.removeItem('role_choice_confirmed');
      sessionStorage.removeItem('hod_active_mode');
      sessionStorage.removeItem('teacher_active_mode');
      sessionStorage.removeItem('hod_english_stream');
      sessionStorage.removeItem('principal_scoped_department_id');
      sessionStorage.removeItem('principal_hod_english_stream');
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
        case 'PARENT':
          navigate('/parent/dashboard', { replace: true });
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
    <div className="flex flex-col lg:flex-row lg:h-screen lg:overflow-hidden min-h-screen w-full overflow-x-hidden bg-[#F8FAF9] selection:bg-[#0D5C46] selection:text-white">
      {/* ── LEFT / TOP CAMPUS HERO PANEL ── */}
      <div className="relative lg:w-1/2 lg:h-full min-h-[290px] sm:min-h-[330px] lg:min-h-0 flex-shrink-0 overflow-hidden">
        <img
          src={chmmCampusBg}
          alt="CHMM College Campus"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        <div className="absolute inset-0 bg-gradient-to-b from-[#052e27]/65 via-[#06372f]/50 to-[#04241e]/90 lg:bg-gradient-to-t lg:from-[#04241e]/90 lg:via-[#06372f]/45 lg:to-black/25" />

        <div className="relative z-10 h-full flex flex-col justify-between p-5 sm:p-7 lg:p-10 xl:p-12 text-white">
          {/* Top Brand Header */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/95 p-1 flex items-center justify-center overflow-hidden shadow-sm shrink-0">
              <img
                src={chmmLogo}
                alt="CHMM College Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <p className="text-sm sm:text-base font-bold tracking-tight leading-none text-white">
                CHMM College
              </p>
              <p className="text-[11px] sm:text-xs text-emerald-100/85 font-medium mt-0.5 leading-none">
                Academic administration
              </p>
            </div>
          </div>

          {/* Hero Block: slightly shifted toward side on mobile/tablet, aligned cleanly on desktop */}
          <div className="space-y-2 max-w-md pl-3 sm:pl-5 lg:pl-0 pt-6 lg:pt-0">
            <span className="inline-block px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/30 backdrop-blur-sm rounded-md border border-white/15">
              ACADEMIC PORTAL
            </span>

            <h1 className="text-3xl sm:text-4xl xl:text-[42px] font-extrabold leading-[1.12] tracking-tight text-white">
              Welcome Back!
            </h1>

            <h3 className="text-lg sm:text-xl font-bold text-emerald-100/95 tracking-tight">
              Access. Manage. Grow.
            </h3>

            <p className="text-xs sm:text-sm text-emerald-50/85 leading-relaxed max-w-sm">
              Connecting learning, people and campus administration through one unified platform.
            </p>

            <div className="hidden lg:block pt-4 border-t border-white/20">
              <p className="text-[11px] text-emerald-100/75 font-medium">
                Academic Excellence. Seamless Collaboration. Connected Campus.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ── RIGHT / BOTTOM SIGN-IN FORM PANEL ── */}
      <div className="flex-1 w-full lg:h-full lg:overflow-y-auto flex flex-col justify-between bg-[#F8FAF9]">
        <div className="flex-1 flex flex-col justify-center px-6 sm:px-10 lg:px-14 xl:px-20 py-7 lg:py-6">
          <div className="w-full max-w-sm mx-auto space-y-5">
            <div className="text-center">
              <span className="text-[10px] font-bold text-[#0D5C46] tracking-widest uppercase block">
                WELCOME TO CHMM
              </span>
              <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight mt-1">
                Sign-in
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Enter your credentials to continue
              </p>
            </div>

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

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email or username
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
                    className="w-full pl-9 pr-3 py-2.5 bg-[#EEF3F7] border border-slate-200/80 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:bg-white focus:ring-2 focus:ring-[#0D5C46]/10 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-11 py-2.5 bg-[#EEF3F7] border border-slate-200/80 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:bg-white focus:ring-2 focus:ring-[#0D5C46]/10 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 px-3 flex items-center justify-center text-slate-400 hover:text-slate-600 transition cursor-pointer"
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

              <div className="flex items-center justify-between text-xs pt-0.5">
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

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] py-2.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-full text-sm font-bold shadow-md shadow-[#0D5C46]/20 flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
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

            <div className="space-y-1.5 text-center text-xs pt-1">
              <p className="text-slate-500">
                Having trouble signing in?{' '}
                <a
                  href="mailto:support@chmm.edu"
                  className="font-semibold text-slate-800 hover:underline"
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

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <Lock className="w-3 h-3 shrink-0" />
              <span>Your academic information, kept secure.</span>
            </div>
          </div>
        </div>

        <footer className="px-6 sm:px-10 lg:px-14 xl:px-20 py-4 border-t border-slate-200/60 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-400 gap-1 flex-shrink-0">
          <span>© 2026 CHMM College. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <Link to="#" className="hover:underline">
              Privacy policy
            </Link>
            <Link to="#" className="hover:underline">
              Terms of service
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
}