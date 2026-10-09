import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!email) return;
    setSubmitted(true);
  };

  return (
    <div className="min-h-screen w-screen bg-[#f3f6f5] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl p-7 sm:p-9 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.03)] space-y-5 text-center">
        
        <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6 stroke-[2]" />
        </div>

        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Password Assistance</h2>
          <p className="text-xs text-slate-400 mt-1">
            {submitted 
              ? 'Request dispatched for administrative review' 
              : 'Enter your institutional email to verify password recovery'}
          </p>
        </div>

        {submitted ? (
          <div className="p-4 bg-slate-50 border border-slate-100 rounded-2xl text-xs text-slate-600 leading-relaxed space-y-2">
            <p>
              Recovery instructions for <strong>{email}</strong> have been submitted.
            </p>
            <p className="text-[11px] text-slate-400">
              For security compliance, active HOD, Faculty, and Student credentials must be re-issued or cleared by your Department Administrator.
            </p>
            <div className="pt-2">
              <Link to="/login" className="inline-flex items-center gap-1.5 text-teal-700 font-bold hover:underline">
                Return to Login <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 text-left">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Institutional Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="email"
                  required
                  placeholder="name@chmm.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 focus:bg-white transition"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-bold transition shadow-sm"
            >
              Request Password Reset
            </button>
          </form>
        )}

        <div className="pt-2">
          <Link to="/login" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 transition">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Login
          </Link>
        </div>

      </div>
    </div>
  );
}