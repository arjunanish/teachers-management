import React from 'react';
import ProgressReportExplorer from '../../components/progress/ProgressReportExplorer';

/**
 * Standalone Principal Progress Report Console (View-Only).
 * Top Department selector -> Batches -> Students List -> Square-Box Progress Report.
 */
export default function PrincipalProgressReport() {
  return (
    <div className="w-full max-w-[1550px] mx-auto pb-12 px-2 sm:px-0">
      <ProgressReportExplorer role="PRINCIPAL" showDepartmentSelector />
    </div>
  );
}
