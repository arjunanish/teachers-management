import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { 
  GraduationCap, 
  Lock, 
  User, 
  ArrowRight, 
  AlertCircle, 
  Loader2, 
  CheckCircle2,
  ShieldAlert
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const navigate = useNavigate();
  const { login } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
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

      // Authenticate with Django Backend
      const user = await login(username.trim(), password);

      // Automatic Role-Based Portal Redirection
      // Automatic Role-Based Portal Redirection
      switch (user.role) {
        case 'HOD':
          navigate('/hod/dashboard', { replace: true });
          break;
        case 'TEACHER':
          navigate('/teacher/dashboard', { replace: true });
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
        setErrorMsg('Cannot reach server. Please check network or backend URL.');
        return;
      }

      const detail = err.response?.data?.detail;
      const code = err.response?.data?.code;

      if (code === 'account_pending' || detail?.toLowerCase().includes('pending')) {
        setAccountStatusError({
          title: 'Account Pending Approval',
          message: detail || 'Your account registration is awaiting administrative approval.',
          type: 'pending'
        });
      } else if (code === 'account_rejected' || detail?.toLowerCase().includes('rejected')) {
        setAccountStatusError({
          title: 'Registration Rejected',
          message: detail || 'Your account application was reviewed and rejected.',
          type: 'rejected'
        });
      } else if (code === 'account_suspended' || detail?.toLowerCase().includes('suspended')) {
        setAccountStatusError({
          title: 'Account Suspended',
          message: detail || 'Your account has been suspended. Please contact the college administration.',
          type: 'suspended'
        });
      } else {
        setErrorMsg(detail || 'Invalid username or password. Please verify credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#f3f6f5] flex items-center justify-center p-4 selection:bg-[#158074] selection:text-white">
      <div className="w-full max-w-md bg-white rounded-3xl p-7 sm:p-9 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.03)] space-y-6">
        
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#093c37] text-emerald-300 flex items-center justify-center mx-auto shadow-md">
            <GraduationCap className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              CHMM College
            </h1>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Institutional Enterprise Management Portal
            </p>
          </div>
        </div>

        {/* Error / Account Status Feedback Banner */}
        {accountStatusError ? (
          <div className={`p-4 rounded-2xl border text-xs space-y-1 ${
            accountStatusError.type === 'pending'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}>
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
          <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        ) : null}

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Username or Email
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                required
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Enter your username or email"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 focus:bg-white transition"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                Password
              </label>
              <Link 
                to="/forgot-password" 
                className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="password"
                required
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 focus:bg-white transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-bold shadow-md shadow-[#093c37]/20 flex items-center justify-center gap-2 transition disabled:opacity-50 mt-2"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                Sign in to Portal <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </form>

        {/* Footer Registration Link */}
        <div className="pt-4 border-t border-slate-100 text-center text-xs text-slate-500 font-medium">
          Don't have an account?{' '}
          <Link to="/register" className="text-teal-700 font-bold hover:underline">
            Register here
          </Link>
        </div>

      </div>
    </div>
  );
}