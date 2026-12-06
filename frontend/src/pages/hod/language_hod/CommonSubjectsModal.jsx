import React, { useState, useEffect, useMemo } from 'react';
import { X, Search, Check, Sparkles } from 'lucide-react';

export default function CommonSubjectsModal({
  isOpen,
  departmentName = '',
  departmentCode = '',
  courses = [],
  initialHasCommon = false,
  initialCommonIds = [],
  saving = false,
  onClose,
  onConfirm,
}) {
  const [hasCommon, setHasCommon] = useState(Boolean(initialHasCommon));
  const [selectedIds, setSelectedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    const normalized = Array.isArray(initialCommonIds) ? initialCommonIds.map(String) : [];
    setHasCommon(Boolean(initialHasCommon || normalized.length > 0));
    setSelectedIds(normalized);
    setSearchQuery('');
    setDropdownOpen(true);
  }, [isOpen, initialHasCommon, initialCommonIds]);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter((c) => {
      const label = `${c.name || ''} ${c.code || ''} ${c.paper_type || ''}`.toLowerCase();
      return label.includes(q);
    });
  }, [courses, searchQuery]);

  if (!isOpen) return null;

  const toggleCourse = (id) => {
    const sid = String(id);
    setSelectedIds((prev) =>
      prev.includes(sid) ? prev.filter((item) => item !== sid) : [...prev, sid]
    );
  };

  const getBadgeStyle = (type) => {
    const t = (type || '').toUpperCase();
    if (t === 'DSE') return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    if (t === 'SEC') return 'bg-purple-50 text-purple-700 border-purple-200';
    if (t === 'VAC') return 'bg-pink-50 text-pink-700 border-pink-200';
    if (t === 'ELECTIVE') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (t === 'MDC') return 'bg-orange-50 text-orange-700 border-orange-200';
    if (t.includes('MINOR')) return 'bg-blue-50 text-blue-700 border-blue-200';
    if (t === 'AEC' || t === 'LANGUAGE') return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  };

  const selectedCourseObjs = courses.filter((c) => selectedIds.includes(String(c.id)));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (hasCommon && selectedIds.length === 0) {
      return; // Require at least one subject if Yes is selected
    }
    onConfirm({
      hasCommonSubjects: hasCommon,
      commonCourseIds: hasCommon ? selectedIds : [],
    });
  };

  const isConfirmDisabled = saving || (hasCommon && selectedIds.length === 0);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4 font-sans">
      <div className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-scaleUp">
        {/* Header */}
        <div className="bg-[#085447] px-6 py-4 text-white flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold tracking-tight leading-snug">
              Common Subjects Configuration
            </h3>
            <p className="text-[11px] text-emerald-100/85 mt-0.5">
              {departmentName || 'Department'}
              {departmentCode ? ` (${departmentCode})` : ''} · Confirm before saving package
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center text-emerald-100 hover:text-white transition cursor-pointer shrink-0 disabled:opacity-50"
            title="Cancel and return to editing"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-800">
              Are there any subjects common to different departments?
            </p>
            <div className="flex items-center gap-6 pt-0.5">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                <input
                  type="radio"
                  name="common_subject_choice"
                  checked={hasCommon}
                  onChange={() => setHasCommon(true)}
                  className="w-4 h-4 accent-[#085447] cursor-pointer"
                />
                <span>Yes</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
                <input
                  type="radio"
                  name="common_subject_choice"
                  checked={!hasCommon}
                  onChange={() => {
                    setHasCommon(false);
                    setSelectedIds([]);
                  }}
                  className="w-4 h-4 accent-[#085447] cursor-pointer"
                />
                <span>No</span>
              </label>
            </div>
          </div>

          {hasCommon && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Select Common Subjects
                </label>
                <span className="text-[11px] font-bold text-[#107b70]">
                  {selectedIds.length} selected
                </span>
              </div>

              {/* Multi-select chips + searchable dropdown */}
              <div className="border border-slate-300 focus-within:border-[#085447] rounded-2xl p-2.5 bg-white space-y-2">
                {selectedCourseObjs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedCourseObjs.map((item) => (
                      <span
                        key={`common-chip-${item.id}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold"
                      >
                        <span className="truncate max-w-[180px]">{item.name}</span>
                        {item.paper_type && (
                          <span
                            className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded border uppercase ${getBadgeStyle(
                              item.paper_type
                            )}`}
                          >
                            {item.paper_type}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleCourse(item.id)}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer ml-0.5"
                          title="Remove subject"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1.5 flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onFocus={() => setDropdownOpen(true)}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setDropdownOpen(true);
                      }}
                      placeholder="Search by name, code, or subject type..."
                      className="w-full text-xs text-slate-800 placeholder-slate-400 outline-none bg-transparent py-1"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setDropdownOpen((v) => !v)}
                    className="text-[11px] font-bold text-[#107b70] hover:underline cursor-pointer shrink-0"
                  >
                    {dropdownOpen ? 'Hide list' : 'Show list'}
                  </button>
                </div>

                {dropdownOpen && (
                  <div className="max-h-48 overflow-y-auto border-t border-slate-100 pt-1.5 space-y-1">
                    {filteredCourses.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-400">
                        No matching subjects in this department basket.
                      </p>
                    ) : (
                      filteredCourses.map((course) => {
                        const checked = selectedIds.includes(String(course.id));
                        return (
                          <button
                            key={`common-opt-${course.id}`}
                            type="button"
                            onClick={() => toggleCourse(course.id)}
                            className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                              checked
                                ? 'bg-emerald-50 text-emerald-950 font-bold border border-emerald-200'
                                : 'hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-semibold">{course.name}</p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="font-mono text-[10.5px] text-slate-500">
                                  {course.code}
                                </span>
                                {course.paper_type && (
                                  <span
                                    className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded border uppercase ${getBadgeStyle(
                                      course.paper_type
                                    )}`}
                                  >
                                    {course.paper_type}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                checked
                                  ? 'bg-[#085447] border-[#085447] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {selectedIds.length === 0 && (
                <p className="text-[11px] font-semibold text-amber-700">
                  Please select at least one common subject above, or switch to &quot;No&quot;.
                </p>
              )}

              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#107b70] shrink-0" />
                <span>
                  Selected subjects will be marked as common/shared for department mapping in Subject Allocation.
                </span>
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isConfirmDisabled}
              className={`px-5 py-2 rounded-xl text-xs font-bold transition shadow-xs ${
                isConfirmDisabled
                  ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  : 'bg-[#085447] hover:bg-[#064237] text-white cursor-pointer'
              }`}
            >
              {saving ? 'Saving Package...' : 'Confirm & Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}