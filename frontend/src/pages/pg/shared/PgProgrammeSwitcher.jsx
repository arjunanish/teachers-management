/**
 * Programme switcher control for PG HOD accounts assigned multiple PG programmes (e.g. MBA | MCA).
 */
export default function PgProgrammeSwitcher({
  programmes = [],
  activeDepartmentId = null,
  onSelectProgramme,
}) {
  if (!Array.isArray(programmes) || programmes.length < 2) {
    return null;
  }

  return (
    <div
      className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5 text-[11px] font-bold shrink-0"
      role="group"
      aria-label="PG programme switcher"
    >
      {programmes.map((prog) => {
        const isCurrent = String(prog.id) === String(activeDepartmentId);
        return (
          <button
            key={prog.id}
            type="button"
            onClick={() => onSelectProgramme && onSelectProgramme(prog)}
            className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
              isCurrent
                ? 'bg-[#085447] text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {prog.programmeKey}
          </button>
        );
      })}
    </div>
  );
}
