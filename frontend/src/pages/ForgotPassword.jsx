import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  GraduationCap, 
  Mail, 
  Lock, 
  Eye, 
  EyeOff, 
  ArrowLeft, 
  ArrowRight, 
  KeyRound, 
  CheckCircle2, 
  AlertCircle, 
  Loader2 
} from 'lucide-react';
import { authService } from '../api/authService';

export default function ForgotPassword() {
  const navigate = useNavigate();

  const [step, setStep] = useState(1); // 1: Request OTP, 2: Verify OTP & New Password, 3: Completed
  const [identifier, setIdentifier] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const [devOtp, setDevOtp] = useState('');

  const handleRequestOTP = async (e) => {
    e.preventDefault();
    if (!identifier.trim()) return;

    setLoading(true);
    setErrorMessage('');

    try {
      const res = await authService.requestPasswordResetOTP(identifier.trim());
      setEmailHint(res.email_hint || identifier.trim());
      if (res.dev_otp) {
        setDevOtp(res.dev_otp);
      }
      setStep(2);
    } catch (err) {
      console.error('Request OTP failed', err);
      const detail = err.response?.data?.error || err.response?.data?.detail;
      setErrorMessage(detail || 'Could not dispatch verification code. Please check your network or email.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    setLoading(true);

    try {
      await authService.verifyPasswordResetOTP({
        identifier: identifier.trim(),
        otp: otpCode.trim(),
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setStep(3);
    } catch (err) {
      console.error('Verify OTP failed', err);
      const detail = err.response?.data?.error || err.response?.data?.detail;
      setErrorMessage(detail || 'Invalid or expired verification code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex flex-col md:flex-row bg-[#F8FAF9] selection:bg-[#0D5C46] selection:text-white">
      {/* Left Column: Campus Hero with Brand Overlay */}
      <div className="relative hidden md:flex md:w-1/2 lg:w-[48%] xl:w-[50%] flex-col justify-between p-10 lg:p-14 text-white overflow-hidden min-h-screen">
        <div className="absolute inset-0 z-0">
          <img 
            src="/chmm_campus.jpg" 
            alt="CHMM College Campus" 
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#073327]/90 via-[#0A4A38]/85 to-[#05251C]/95 backdrop-blur-[1px]" />
        </div>

        <div className="relative z-10 flex flex-col justify-between h-full space-y-12">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow-lg shadow-black/10">
              <GraduationCap className="w-6 h-6 stroke-[2]" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-white leading-none">CHMM College</h2>
              <p className="text-xs text-emerald-200/90 font-medium mt-1">Academic administration</p>
            </div>
          </div>

          <div className="space-y-4 max-w-md my-auto">
            <span className="inline-block px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-200 bg-white/10 rounded-full border border-white/15 backdrop-blur-sm">
              CREDENTIAL ASSISTANCE
            </span>
            <h1 className="text-3xl lg:text-4xl xl:text-5xl font-black text-white leading-[1.15] tracking-tight">
              Secure password recovery.
            </h1>
            <p className="text-sm text-emerald-100/90 leading-relaxed font-normal">
              Verify your institutional email address to securely reset your credentials and restore access to your academic portal.
            </p>
          </div>

          <div className="pt-6 border-t border-white/20">
            <p className="text-xs text-emerald-200/80 font-medium">
              Connected families. Confident learners.
            </p>
          </div>
        </div>
      </div>

      {/* Right Column: Clean Recovery Card */}
      <div className="flex-1 flex flex-col justify-between p-6 sm:p-10 md:p-12 lg:p-16 bg-[#F8FAF9] min-h-screen">
        {/* Mobile Header */}
        <div className="md:hidden flex items-center gap-2.5 pb-6 border-b border-slate-200/60">
          <div className="w-9 h-9 rounded-xl bg-[#0D5C46] flex items-center justify-center text-white shadow">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 leading-none">CHMM College</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Password Recovery</p>
          </div>
        </div>

        {/* Center Container */}
        <div className="w-full max-w-md mx-auto my-auto py-6 sm:py-8 space-y-6">
          <div>
            <span className="text-[11px] font-bold text-[#0D5C46] tracking-widest uppercase">
              SECURITY VERIFICATION
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1">
              Reset your password
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              {step === 1 && 'Enter your institutional email or username to receive a verification code.'}
              {step === 2 && `Enter the 6-digit code dispatched to ${emailHint}.`}
              {step === 3 && 'Your password has been successfully updated.'}
            </p>
          </div>

          {/* Feedback error */}
          {errorMessage && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Step 1: Request OTP */}
          {step === 1 && (
            <form onSubmit={handleRequestOTP} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Institutional Email or Username
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    placeholder="name@chmm.edu or username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    className="w-full pl-10 pr-3.5 py-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-xl text-sm font-bold shadow-md shadow-[#0D5C46]/20 flex items-center justify-center gap-2 transition disabled:opacity-50 mt-2"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Send Verification Code <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* Step 2: Verify Code and Set New Password */}
          {step === 2 && (
            <form onSubmit={handleVerifyOTP} className="space-y-4">
              {devOtp && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-mono">
                  <strong>Verification Code (Dev):</strong> {devOtp}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  6-Digit Verification Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#0D5C46] absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="123456"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="w-full pl-10 pr-3.5 py-3 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold tracking-widest text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    placeholder="Min. 8 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full pl-10 pr-10 py-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600 transition"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    placeholder="Repeat new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full pl-10 pr-10 py-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/10 transition shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600 transition"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-xl text-sm font-bold shadow-md shadow-[#0D5C46]/20 flex items-center justify-center gap-2 transition disabled:opacity-50 mt-2"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Confirm & Update Password <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* Step 3: Success Screen */}
          {step === 3 && (
            <div className="text-center space-y-4 py-4">
              <div className="w-14 h-14 bg-emerald-100 text-[#0D5C46] rounded-2xl flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-8 h-8 stroke-[2.5]" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Password Reset Complete</h3>
              <p className="text-xs text-slate-500 leading-relaxed max-w-xs mx-auto">
                Your password has been updated. You can now log into your account using your new credentials.
              </p>
              <div className="pt-2">
                <Link
                  to="/login"
                  className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 bg-[#0D5C46] hover:bg-[#0A4A38] text-white rounded-xl text-sm font-bold shadow-md shadow-[#0D5C46]/20 transition"
                >
                  Proceed to Login <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          )}

          {/* Back to Login link */}
          <div className="pt-2 text-center text-xs">
            <Link to="/login" className="inline-flex items-center gap-1.5 font-bold text-[#0D5C46] hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> Return to Login
            </Link>
          </div>
        </div>

        {/* Footer */}
        <div className="pt-6 border-t border-slate-200/60 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-400 gap-2">
          <span>© 2026 CHMM College. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <Link to="#" className="hover:underline">Privacy policy</Link>
            <Link to="#" className="hover:underline">Terms of service</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
