import React, { useState, useEffect, useMemo } from 'react';
import { Globe, Check, Loader2, Save, AlertCircle } from 'lucide-react';
import { hodService } from '../../api/hodService';

/**
 * Inline Common / Sharing Subjects toggle with per-subject tick checkboxes and direct Save
 * inside Faculty Allocation. Allows toggling Common back ON/OFF at any time and enables
 * Sharing exclusively for ticked subjects in PostgreSQL.
 */
export default function CommonSharingConfigBar({
  basketId,
  courses = [],
  hasCommon = false,
  readOnly = false,
  streamParams = {},
  onSaved,
  onNotify,
}) {
  const savedCommonIds = useMemo(
    () =>
      courses
        .filter((c) => Boolean(c.is_common || c.is_common_subject))
        .map((c) => String(c.basket_item_id || c.id)),
    [courses]
  );

  const savedHasCommon = Boolean(hasCommon || savedCommonIds.length > 0);

  const [commonEnabled, setCommonEnabled] = useState(savedHasCommon);
  const [selectedIds, setSelectedIds] = useState(savedCommonIds);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCommonEnabled(savedHasCommon);
    setSelectedIds(savedCommonIds);
  }, [basketId, savedHasCommon, savedCommonIds]);

  const isDirty = useMemo(() => {
    if (Boolean(commonEnabled) !== savedHasCommon) return true;
    const curSorted = [...selectedIds].map(String).sort().join(',');
    const prevSorted = [...savedCommonIds].map(String).sort().join(',');
    return curSorted !== prevSorted;
  }, [commonEnabled, savedHasCommon, selectedIds, savedCommonIds]);

  if (!basketId || !Array.isArray(courses) || courses.length === 0) {
    return null;
  }

  const toggleItem = (rawId) => {
    if (readOnly || saving) return;
    const idStr = String(rawId);
    setSelectedIds((prev) =>
      prev.includes(idStr) ? prev.filter((x) => x !== idStr) : [...prev, idStr]
    );
  };

  const handleToggleCommon = (nextVal) => {
    if (readOnly || saving) return;
    setCommonEnabled(nextVal);
    if (!nextVal) {
      setSelectedIds([]);
    }
  };

  const handleSelectAll = () => {
    if (readOnly || saving) return;
    setSelectedIds(courses.map((c) => String(c.basket_item_id || c.id)));
  };

  const handleClearAll = () => {
    if (readOnly || saving) return;
    setSelectedIds([]);
  };

  const handleSaveCommon = async () => {
    if (readOnly || saving) return;
    if (commonEnabled && selectedIds.length === 0) {
      if (onNotify) {
        onNotify(
          'warning',
          'Select Common Subject(s)',
          'Tick at least one subject to enable Sharing, or switch Common to No.'
        );
      }
      return;
    }

    try {
      setSaving(true);
      await hodService.saveCommonSubjects({
        course_basket_id: basketId,
        has_common_subjects: Boolean(commonEnabled),
        common_subject_ids: commonEnabled ? selectedIds : [],
        ...streamParams,
      });

      if (onNotify) {
        onNotify(
          'success',
          'Common Subjects Updated',
          commonEnabled
            ? `Sharing enabled for ${selectedIds.length} ticked subject(s).`
            : 'Common / Sharing disabled for this semester package.'
        );
      }

      if (typeof onSaved === 'function') {
        await onSaved();
      }
    } catch (err) {
      if (onNotify) {
        onNotify(
          'error',
          'Common Save Failed',
          err?.response?.data?.detail || err?.message || 'Unable to save Common Subjects selection.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const isSaveDisabled = saving || !isDirty || (commonEnabled && selectedIds.length === 0);

  return (
    <div className="rounded-2xl border border-teal-200/80 bg-teal-50/40 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white border border-teal-200 text-[#085447] flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-slate-900">
              Common / Cross-Department Sharing Subjects
            </p>
            <p className="text-[11px] text-slate-600">
              Toggle Common on to enable Sharing only for the specific subjects you tick below.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 text-[11px] font-bold"
            role="group"
            aria-label="Common subjects toggle"
          >
            <button
              type="button"
              disabled={readOnly || saving}
              onClick={() => handleToggleCommon(true)}
              className={`px-3 py-1 rounded-lg transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                commonEnabled
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Yes (Common)
            </button>
            <button
              type="button"
              disabled={readOnly || saving}
              onClick={() => handleToggleCommon(false)}
              className={`px-3 py-1 rounded-lg transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                !commonEnabled
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              No
            </button>
          </div>

          {!readOnly && (
            <button
              type="button"
              disabled={isSaveDisabled}
              onClick={handleSaveCommon}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                isSaveDisabled
                  ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  : 'bg-[#085447] hover:bg-[#064238] text-white shadow-2xs cursor-pointer'
              }`}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Saving...' : isDirty ? 'Save Common' : 'Saved'}</span>
            </button>
          )}
        </div>
      </div>

      {commonEnabled && (
        <div className="bg-white rounded-xl border border-teal-200/70 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-slate-700">
              Tick subject(s) to enable Sharing ({selectedIds.length}/{courses.length} selected):
            </span>
            {!readOnly && (
              <div className="flex items-center gap-3 font-bold">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="text-[#085447] hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="text-slate-500 hover:text-rose-600 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {courses.map((c) => {
              const idStr = String(c.basket_item_id || c.id);
              const checked = selectedIds.includes(idStr);
              return (
                <label
                  key={`common-chk-${idStr}`}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-xs transition select-none ${
                    readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'
                  } ${
                    checked
                      ? 'bg-teal-50/70 border-teal-400 text-slate-900 shadow-2xs'
                      : 'bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={readOnly || saving}
                    checked={checked}
                    onChange={() => toggleItem(idStr)}
                    className="sr-only"
                  />
                  <span
                    className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-[#085447] border-[#085447] text-white'
                        : 'bg-white border-slate-300'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-[10.5px] text-teal-900">
                        {c.code}
                      </span>
                      {c.paper_type && (
                        <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-600">
                          {c.paper_type}
                        </span>
                      )}
                    </div>
                    <p className="font-semibold text-xs leading-snug truncate mt-0.5">{c.name}</p>
                  </div>
                </label>
              );
            })}
          </div>

          {selectedIds.length === 0 && (
            <p className="text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Tick at least one subject above and click &quot;Save Common&quot; to enable Sharing.</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
