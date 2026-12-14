import React from 'react';
import { ShieldAlert, Building } from 'lucide-react';

/**
 * Shown when an approved HOD or faculty account has no department assigned yet,
 * preventing any fallback or cross-department College Basket rendering.
 */
export default function DepartmentPendingNotice({
  title = 'Department Assignment Pending',
  message = 'Your account has been approved by the Principal, but no department has been assigned to you yet. Once the Principal assigns your department inside Principal Departments, your College Basket and curriculum controls will appear here.',
  moduleName = 'College Basket',
}) {
  return (
    <div className="w-full max-w-3xl mx-auto my-6 bg-white rounded-3xl border border-amber-200 shadow-xs p-6 sm:p-8 text-slate-800">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-900">
            <Building className="w-3 h-3" />
            <span>{moduleName}</span>
          </div>
          <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
            {title}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {message}
          </p>
        </div>
      </div>
    </div>
  );
}
