import React from 'react';
import { BookMarked } from 'lucide-react';

export { default as StudentProfile } from './StudentProfile';
export { default as StudentProgressReport } from './StudentProgressReport';
export { default as StudentDisciplinary } from './StudentDisciplinaryRecords';
export { default as StudentDisciplinaryRecords } from './StudentDisciplinaryRecords';

export function StudentNotes() {
  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Lecture Notes</h1>
      <div className="bg-white rounded-2xl border border-slate-200/70 p-12 text-center text-slate-400 space-y-3 shadow-2xs">
        <BookMarked className="w-10 h-10 mx-auto text-slate-300" />
        <h3 className="text-base font-bold text-slate-700">Course Materials &amp; Lecture Notes</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">Subject study materials and resources shared by faculty.</p>
      </div>
    </div>
  );
}
