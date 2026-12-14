import React from 'react';
import { Languages } from 'lucide-react';

/**
 * Normalizes active Second Language groups from backend PostgreSQL payloads
 * without falling back to hardcoded empty phantom languages.
 */
export function buildDynamicLanguageOptions(secondLanguageGroups, secondLanguagePapers = []) {
  if (Array.isArray(secondLanguageGroups) && secondLanguageGroups.length > 0) {
    return secondLanguageGroups.map((grp) => ({
      id: String(grp.id),
      label: grp.label || grp.name || String(grp.id),
      department_id: grp.department_id ?? null,
      papers: Array.isArray(grp.papers) ? grp.papers : [],
    }));
  }

  const byKey = new Map();
  for (const paper of secondLanguagePapers || []) {
    const langCode = String(paper?.language_code || '').toUpperCase().trim();
    const deptName = String(paper?.department_name || paper?.department || '')
      .replace(/^Department of\s+/i, '')
      .replace(/^Dept\. of\s+/i, '')
      .trim();
    const codeUp = String(paper?.code || paper?.course_code || '').toUpperCase();
    const key =
      langCode ||
      (codeUp.includes('MAL') ? 'MAL' : codeUp.includes('HIN') ? 'HIN' : codeUp.includes('ARB') ? 'ARB' : deptName.toUpperCase() || 'LANG');
    const label =
      deptName ||
      (key === 'MAL' ? 'Malayalam' : key === 'HIN' ? 'Hindi' : key === 'ARB' ? 'Arabic' : key);
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: key,
        label,
        department_id: paper?.department_id ?? null,
        papers: [],
      });
    }
    byKey.get(key).papers.push(paper);
  }
  return Array.from(byKey.values());
}

/**
 * Resolves the matching language group ID for an existing course basket item ID or paper object.
 */
export function resolveLanguageGroupForPaper(languageOptions, paperOrItemId) {
  if (!Array.isArray(languageOptions) || languageOptions.length === 0) return '';
  const targetId =
    typeof paperOrItemId === 'object' && paperOrItemId !== null
      ? String(paperOrItemId.item_id || paperOrItemId.id || '')
      : String(paperOrItemId || '');

  if (targetId) {
    const matchedById = languageOptions.find((opt) =>
      (opt.papers || []).some((p) => String(p.item_id || p.id) === targetId)
    );
    if (matchedById) return matchedById.id;
  }

  if (typeof paperOrItemId === 'object' && paperOrItemId !== null) {
    const langCode = String(paperOrItemId.language_code || '').toUpperCase().trim();
    const code = String(paperOrItemId.code || paperOrItemId.course_code || '').toUpperCase();
    const matchedByMeta = languageOptions.find(
      (opt) =>
        (langCode && String(opt.id).toUpperCase() === langCode) ||
        code.includes(String(opt.id).toUpperCase())
    );
    if (matchedByMeta) return matchedByMeta.id;
  }

  return '';
}

/**
 * Shared Second Language selector block for Sem 1-2 Course Registration
 * used by both Class Teacher and Student registration modals.
 */
export default function SecondLanguageSelector({
  languageOptions = [],
  selectedLanguageDept = '',
  selectedSecondLangId = '',
  onSelectLanguage,
  onSelectPaper,
}) {
  const totalPapersCount = languageOptions.reduce(
    (sum, opt) => sum + (opt.papers?.length || 0),
    0
  );
  const selectableLanguages =
    totalPapersCount > 0
      ? languageOptions.filter((opt) => (opt.papers?.length || 0) > 0)
      : languageOptions;
  const activeGroup = selectableLanguages.find((o) => o.id === selectedLanguageDept);
  const activePapers = activeGroup?.papers || [];
  const availableLabels = selectableLanguages.map((o) => o.label).filter(Boolean);
  const subtitle =
    availableLabels.length > 0 ? `(${availableLabels.join(' / ')})` : '(Configured Languages)';

  return (
    <div className="p-4 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
          <Languages className="w-4 h-4 text-[#085447]" />
          <span>3. Second Language Choice {subtitle}</span>
        </h4>
        {selectedSecondLangId && (
          <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
            Selected ✓
          </span>
        )}
      </div>

      {selectableLanguages.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectableLanguages.map((lang) => {
            const count = lang.papers?.length || 0;
            const isSelected = lang.id === selectedLanguageDept;
            return (
              <button
                key={`lang-pill-${lang.id}`}
                type="button"
                onClick={() => onSelectLanguage(lang.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                  isSelected
                    ? 'bg-[#085447] text-white border-[#085447] shadow-xs'
                    : count > 0
                    ? 'bg-white text-slate-700 border-slate-200 hover:border-[#085447]/50 hover:text-[#085447]'
                    : 'bg-slate-100 text-slate-400 border-slate-200'
                }`}
              >
                <span>{lang.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : count > 0
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {totalPapersCount === 0 ? (
        <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          No active Second Language subjects have been published for this semester yet.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              Step 1: Choose Language
            </label>
            <select
              className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
              value={selectedLanguageDept}
              onChange={(e) => onSelectLanguage(e.target.value)}
            >
              <option value="">-- Select Language --</option>
              {selectableLanguages.map((lang) => (
                <option key={`lang-opt-${lang.id}`} value={lang.id}>
                  {lang.label} ({lang.papers?.length || 0}{' '}
                  {(lang.papers?.length || 0) === 1 ? 'Paper' : 'Papers'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              Step 2: Language Subject
            </label>
            <select
              className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
              disabled={!selectedLanguageDept || activePapers.length === 0}
              value={selectedSecondLangId}
              onChange={(e) => onSelectPaper(e.target.value)}
            >
              <option value="">
                {!selectedLanguageDept
                  ? '-- Choose Language First --'
                  : activePapers.length === 0
                  ? '-- No Papers Configured --'
                  : '-- Select Language Paper --'}
              </option>
              {activePapers.map((p) => {
                const pid = String(p.item_id || p.id);
                const pCode = p.code || p.course_code || '';
                const pName = p.name || p.course_name || '';
                const fac = p.faculty_name ? ` · ${p.faculty_name}` : '';
                return (
                  <option key={`lang-sub-${pid}`} value={pid}>
                    {pCode} - {pName} ({p.credits || 3} Cr{fac})
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
