import { useState } from 'react';
import ProgressReportExplorer from '../../components/progress/ProgressReportExplorer';
import MbaProgressReportExplorer from '../pg/mba/principal/MbaProgressReportExplorer';
import McaProgressReportExplorer from '../pg/mca/principal/McaProgressReportExplorer';

/**
 * Standalone Principal Progress Report Console (View-Only).
 * Supports UG/PG standard progress reports plus isolated PG MBA & PG MCA views.
 */
export default function PrincipalProgressReport() {
  const [academicLevel, setAcademicLevel] = useState('UG');
  const [schemeMode, setSchemeMode] = useState('STANDARD'); // 'STANDARD' | 'MBA' | 'MCA'

  return (
    <div className="w-full max-w-[1550px] mx-auto pb-12 px-2 sm:px-0 space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setSchemeMode('STANDARD')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
            schemeMode === 'STANDARD'
              ? 'bg-[#085447] text-white border-[#085447]'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Standard UG / PG Explorer
        </button>
        <button
          type="button"
          onClick={() => setSchemeMode('MBA')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
            schemeMode === 'MBA'
              ? 'bg-[#085447] text-white border-[#085447]'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          PG MBA Progress Report
        </button>
        <button
          type="button"
          onClick={() => setSchemeMode('MCA')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
            schemeMode === 'MCA'
              ? 'bg-[#085447] text-white border-[#085447]'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          PG MCA Result Sheets
        </button>
      </div>

      {schemeMode === 'MBA' ? (
        <MbaProgressReportExplorer role="PRINCIPAL" />
      ) : schemeMode === 'MCA' ? (
        <McaProgressReportExplorer role="PRINCIPAL" />
      ) : (
        <ProgressReportExplorer
          role="PRINCIPAL"
          academicLevel={academicLevel}
          onAcademicLevelChange={setAcademicLevel}
          showDepartmentSelector
          showLevelSwitcher
        />
      )}
    </div>
  );
}