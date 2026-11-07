import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

export default function LeaveManagement() {
  const navigate = useNavigate();

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-8 animate-fadeIn">
      <button
        onClick={() => navigate('/hod/faculty')}
        className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5 hover:underline cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
      </button>
          <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/profiles')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Teacher Profiles
  </button>
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/workload')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Workload
  </button>
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/subject-allocation')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Subject Allocation
  </button>
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/class-teacher')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Class Teacher Assignment
  </button>
  <button 
    type="button"
    onClick={() => navigate('/hod/faculty/leave')} 
    className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
  >
    Leave Management
  </button>
</div>

      <div className="bg-white rounded-2xl p-8 border border-slate-100 shadow-2xs max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6 stroke-[2]" />
        </div>
        <div>
          <h3 className="text-base font-bold text-slate-900">Department Leave Management</h3>
          <p className="text-xs text-slate-500 leading-relaxed mt-1">
            All faculty members in the department are currently recorded as active on duty. No pending leave requests or substitute delegations require approval.
          </p>
        </div>
        <div className="pt-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
            100% Faculty Active on Duty
          </span>
        </div>
      </div>
    </div>
  );
}
