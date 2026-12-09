import React from 'react';
import ProgressReportExplorer from '../../../components/progress/ProgressReportExplorer';

/**
 * Class Teacher Progress Report view (View-Only).
 * Lists students of the assigned class -> Click a student to open Square-Box Progress Report.
 */
export default function TeacherProgressReport({ onBack = null }) {
  return (
    <div className="w-full max-w-[1500px] mx-auto pb-12 px-2 sm:px-0">
      <ProgressReportExplorer
        role="CLASS_TEACHER"
        startAtStudents
        onBack={onBack}
        backLabel="Back to Students Hub"
      />
    </div>
  );
}
