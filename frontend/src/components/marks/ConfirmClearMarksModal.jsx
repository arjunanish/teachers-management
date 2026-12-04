import React from 'react';
import { Trash2, Loader2, X } from 'lucide-react';

export default function ConfirmClearMarksModal({
  isOpen,
  clearing = false,
  subtitle = 'This will clear all entered and saved marks for this subject assignment.',
  onCancel,
  onConfirm,
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-marks-title"
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-rose-700">
            <Trash2 className="w-4 h-4 shrink-0" />
            <h3 id="clear-marks-title" className="text-sm font-black text-slate-900">
              Do you want to clear all?
            </h3>
          </div>
          <button
            type="button"
            disabled={clearing}
            onClick={onCancel}
            className="p-1 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
            aria-label="Close confirmation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 text-xs text-slate-600 leading-relaxed">{subtitle}</div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={clearing}
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={clearing}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>Clear All</span>
          </button>
        </div>
      </div>
    </div>
  );
}
