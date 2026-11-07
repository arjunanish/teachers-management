with open('frontend/src/pages/class_teacher/student/CourseRegistration.jsx', 'r', encoding='utf-8') as f:
    text = f.read()

# 1. Update State Definitions
old_states = '''  // Junior Dropdown States (Sem 1, 2, 3)
  const [selectedMinorDeptId, setSelectedMinorDeptId] = useState('');
  const [selectedMinor1Id, setSelectedMinor1Id] = useState('');
  const [selectedMinor2Id, setSelectedMinor2Id] = useState('');
  const [selectedMdcId, setSelectedMdcId] = useState('');'''

new_states = '''  // Junior Cascading Stream States (Sem 1, 2, 3)
  const [selectedMinor1DeptId, setSelectedMinor1DeptId] = useState('');
  const [selectedMinor1Id, setSelectedMinor1Id] = useState('');
  const [minor1Papers, setMinor1Papers] = useState([]);
  const [loadingM1Papers, setLoadingM1Papers] = useState(false);

  const [selectedMinor2DeptId, setSelectedMinor2DeptId] = useState('');
  const [selectedMinor2Id, setSelectedMinor2Id] = useState('');
  const [minor2Papers, setMinor2Papers] = useState([]);
  const [loadingM2Papers, setLoadingM2Papers] = useState(false);

  const [selectedMdcDeptId, setSelectedMdcDeptId] = useState('');
  const [selectedMdcId, setSelectedMdcId] = useState('');
  const [mdcPapers, setMdcPapers] = useState([]);
  const [loadingMdcPapers, setLoadingMdcPapers] = useState(false);'''

assert old_states in text, "old_states not found in CourseRegistration.jsx!"
text = text.replace(old_states, new_states, 1)

# 2. Update handleOpenAssignModal and Department Handlers
old_modal_handlers = '''      if (isJunior) {
        // JUNIOR WORKFLOW: Map existing registrations to Minor 1, Minor 2, and MDC dropdowns
        let matchedDeptId = '';
        let m1 = '', m2 = '', mdc = '';

        if (cfg?.eligible_departments && registeredIds.length > 0) {
          for (const dept of cfg.eligible_departments) {
            const minors = (dept.papers || []).filter(
              p => p.paper_type === 'MINOR' && registeredIds.includes(String(p.item_id))
            );
            const mdcs = (dept.papers || []).filter(
              p => p.paper_type === 'MDC' && registeredIds.includes(String(p.item_id))
            );

            if (minors.length > 0 || mdcs.length > 0) {
              matchedDeptId = String(dept.department_id);
              if (minors[0]) m1 = String(minors[0].item_id);
              if (minors[1]) m2 = String(minors[1].item_id);
              if (mdcs[0]) mdc = String(mdcs[0].item_id);
              break;
            }
          }
        }

        if (!matchedDeptId && cfg?.eligible_departments?.length > 0) {
          matchedDeptId = String(cfg.eligible_departments[0].department_id);
        }

        setSelectedMinorDeptId(matchedDeptId);
        setSelectedMinor1Id(m1);
        setSelectedMinor2Id(m2);
        setSelectedMdcId(mdc);
      } else {
        // SENIOR WORKFLOW (S4+): Pre-select either already registered papers or all active papers
        if (registeredIds.length > 0) {
          setSeniorSelectedIds(new Set(registeredIds));
        } else {
          const allItemIds = (cfg?.available_papers || []).map(p => String(p.item_id));
          setSeniorSelectedIds(new Set(allItemIds));
        }
      }

    } catch (err) {
      console.error('Failed to fetch registration config:', err);
    } finally {
      setModalLoading(false);
    }
  };

  // Junior Department change handler (resets minor dropdowns on change)
  const handleDepartmentChange = (newDeptId) => {
    setSelectedMinorDeptId(newDeptId);
    setSelectedMinor1Id('');
    setSelectedMinor2Id('');
    setSelectedMdcId('');
  };'''

new_modal_handlers = '''      if (isJunior) {
        // JUNIOR CASCADING WORKFLOW: Map streams independently
        const m1Depts = cfg?.minor_1_departments || cfg?.eligible_departments || [];
        const m2Depts = cfg?.minor_2_departments || cfg?.eligible_departments || [];
        const mdcDepts = cfg?.mdc_departments || cfg?.eligible_departments || [];

        let m1Dept = '', m1Val = '';
        let m2Dept = '', m2Val = '';
        let mdcDept = '', mdcVal = '';

        if (registeredIds.length > 0) {
          for (const d of m1Depts) {
            const hit = (d.papers || []).find(p => registeredIds.includes(String(p.item_id)));
            if (hit) {
              m1Dept = String(d.department_id);
              m1Val = String(hit.item_id);
              break;
            }
          }
          for (const d of m2Depts) {
            const hit = (d.papers || []).find(p => registeredIds.includes(String(p.item_id)) && String(p.item_id) !== m1Val);
            if (hit) {
              m2Dept = String(d.department_id);
              m2Val = String(hit.item_id);
              break;
            }
          }
          for (const d of mdcDepts) {
            const hit = (d.papers || []).find(p => registeredIds.includes(String(p.item_id)));
            if (hit) {
              mdcDept = String(d.department_id);
              mdcVal = String(hit.item_id);
              break;
            }
          }
        }

        if (!m1Dept && m1Depts.length > 0) m1Dept = String(m1Depts[0].department_id);
        if (!m2Dept && m2Depts.length > 0) {
          const distinct = m2Depts.find(d => String(d.department_id) !== m1Dept);
          m2Dept = String((distinct || m2Depts[0]).department_id);
        }
        if (!mdcDept && mdcDepts.length > 0) {
          const langDept = mdcDepts.find(d => (d.department_name || '').toLowerCase().includes('lang') || d.is_language_department);
          mdcDept = String((langDept || mdcDepts[0]).department_id);
        }

        setSelectedMinor1DeptId(m1Dept);
        setSelectedMinor1Id(m1Val);
        setSelectedMinor2DeptId(m2Dept);
        setSelectedMinor2Id(m2Val);
        setSelectedMdcDeptId(mdcDept);
        setSelectedMdcId(mdcVal);

        // Preload department papers
        if (m1Dept) {
          teacherService.getDepartmentPapers({ department_id: m1Dept, semester: selectedSemester, stream: 'MINOR_1' })
            .then(res => setMinor1Papers(res || []))
            .catch(() => {
              const d = m1Depts.find(x => String(x.department_id) === m1Dept);
              setMinor1Papers(d?.papers || []);
            });
        } else {
          setMinor1Papers([]);
        }

        if (m2Dept) {
          teacherService.getDepartmentPapers({ department_id: m2Dept, semester: selectedSemester, stream: 'MINOR_2' })
            .then(res => setMinor2Papers(res || []))
            .catch(() => {
              const d = m2Depts.find(x => String(x.department_id) === m2Dept);
              setMinor2Papers(d?.papers || []);
            });
        } else {
          setMinor2Papers([]);
        }

        if (mdcDept) {
          teacherService.getDepartmentPapers({ department_id: mdcDept, semester: selectedSemester, stream: 'MDC' })
            .then(res => setMdcPapers(res || []))
            .catch(() => {
              const d = mdcDepts.find(x => String(x.department_id) === mdcDept);
              setMdcPapers(d?.papers || cfg?.mdc_papers || []);
            });
        } else {
          setMdcPapers(cfg?.mdc_papers || []);
        }
      } else {
        // SENIOR WORKFLOW (S4+): Pre-select either already registered papers or all active papers
        if (registeredIds.length > 0) {
          setSeniorSelectedIds(new Set(registeredIds));
        } else {
          const allItemIds = (cfg?.available_papers || []).map(p => String(p.item_id));
          setSeniorSelectedIds(new Set(allItemIds));
        }
      }

    } catch (err) {
      console.error('Failed to fetch registration config:', err);
    } finally {
      setModalLoading(false);
    }
  };

  // Dynamic Fetch Handlers for Cascading Stream Dropdowns
  const handleMinor1DeptChange = async (deptId) => {
    setSelectedMinor1DeptId(deptId);
    setSelectedMinor1Id('');
    if (!deptId) {
      setMinor1Papers([]);
      return;
    }
    try {
      setLoadingM1Papers(true);
      const papers = await teacherService.getDepartmentPapers({
        department_id: deptId,
        semester: selectedSemester,
        stream: 'MINOR_1'
      });
      setMinor1Papers(papers || []);
    } catch (err) {
      console.error('Failed to fetch Minor 1 papers:', err);
      const dept = modalConfig?.minor_1_departments?.find(d => String(d.department_id) === String(deptId));
      setMinor1Papers(dept?.papers || []);
    } finally {
      setLoadingM1Papers(false);
    }
  };

  const handleMinor2DeptChange = async (deptId) => {
    setSelectedMinor2DeptId(deptId);
    setSelectedMinor2Id('');
    if (!deptId) {
      setMinor2Papers([]);
      return;
    }
    try {
      setLoadingM2Papers(true);
      const papers = await teacherService.getDepartmentPapers({
        department_id: deptId,
        semester: selectedSemester,
        stream: 'MINOR_2'
      });
      setMinor2Papers(papers || []);
    } catch (err) {
      console.error('Failed to fetch Minor 2 papers:', err);
      const dept = modalConfig?.minor_2_departments?.find(d => String(d.department_id) === String(deptId));
      setMinor2Papers(dept?.papers || []);
    } finally {
      setLoadingM2Papers(false);
    }
  };

  const handleMdcDeptChange = async (deptId) => {
    setSelectedMdcDeptId(deptId);
    setSelectedMdcId('');
    if (!deptId) {
      setMdcPapers([]);
      return;
    }
    try {
      setLoadingMdcPapers(true);
      const papers = await teacherService.getDepartmentPapers({
        department_id: deptId,
        semester: selectedSemester,
        stream: 'MDC'
      });
      setMdcPapers(papers || []);
    } catch (err) {
      console.error('Failed to fetch MDC papers:', err);
      const dept = modalConfig?.mdc_departments?.find(d => String(d.department_id) === String(deptId));
      setMdcPapers(dept?.papers || modalConfig?.mdc_papers || []);
    } finally {
      setLoadingMdcPapers(false);
    }
  };'''

assert old_modal_handlers in text, "old_modal_handlers not found in CourseRegistration.jsx!"
text = text.replace(old_modal_handlers, new_modal_handlers, 1)

# 3. Update Modal JSX for Junior Cascading Streams
old_junior_jsx = '''                {/* 2. Inter-Departmental Minors & MDC Dropdowns */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                      2. External Stream Selection (Minor 1, Minor 2 & MDC)
                    </label>
                    <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                      3 Papers Required
                    </span>
                  </div>

                  {/* Offering Department Dropdown */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Select Offering Department (Excludes {modalConfig.department_name} & Allied):
                    </label>
                    <select
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#085447] focus:bg-white transition cursor-pointer"
                      value={selectedMinorDeptId}
                      onChange={(e) => handleDepartmentChange(e.target.value)}
                    >
                      <option value="">-- Choose External Department --</option>
                      {(modalConfig.eligible_departments || []).map((dept) => (
                        <option key={dept.department_id} value={dept.department_id}>
                          {dept.department_name} ({dept.department_code}) — {dept.papers.length} Papers Offered
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Minor 1, Minor 2, and MDC Dropdowns */}
                  {selectedMinorDeptId ? (() => {
                    const currentDept = modalConfig.eligible_departments.find(
                      d => String(d.department_id) === String(selectedMinorDeptId)
                    );
                    const minorPapers = (currentDept?.papers || []).filter(p => p.paper_type === 'MINOR');
                    const mdcPapers = (modalConfig?.mdc_papers && modalConfig.mdc_papers.length > 0) ? modalConfig.mdc_papers : (currentDept?.papers || []).filter(p => p.paper_type === 'MDC');

                    return (
                      <div className="space-y-3 p-4 bg-slate-50/70 rounded-2xl border border-slate-200">
                        
                        {/* DROPDOWN 1: MINOR 1 */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                            <span>Minor Paper 1:</span>
                            {selectedMinor1Id && <span className="text-[10px] text-emerald-600 font-bold">Selected ✓</span>}
                          </label>
                          <select
                            className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                            value={selectedMinor1Id}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val && val === selectedMinor2Id) {
                                alert("Minor 1 and Minor 2 cannot be the same paper.");
                                return;
                              }
                              setSelectedMinor1Id(val);
                            }}
                          >
                            <option value="">-- Select Minor 1 --</option>
                            {minorPapers.map((p) => (
                              <option key={p.item_id} value={p.item_id}>
                                {p.code} - {p.name} ({p.credits} Credits)
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* DROPDOWN 2: MINOR 2 */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                            <span>Minor Paper 2:</span>
                            {selectedMinor2Id && <span className="text-[10px] text-emerald-600 font-bold">Selected ✓</span>}
                          </label>
                          <select
                            className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                            value={selectedMinor2Id}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val && val === selectedMinor1Id) {
                                alert("Minor 2 and Minor 1 cannot be the same paper.");
                                return;
                              }
                              setSelectedMinor2Id(val);
                            }}
                          >
                            <option value="">-- Select Minor 2 --</option>
                            {minorPapers.map((p) => (
                              <option key={p.item_id} value={p.item_id}>
                                {p.code} - {p.name} ({p.credits} Credits)
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* DROPDOWN 3: MDC */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                            <span>Multidisciplinary Course (MDC):</span>
                            {selectedMdcId && <span className="text-[10px] text-blue-600 font-bold">Selected ✓</span>}
                          </label>
                          <select
                            className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                            value={selectedMdcId}
                            onChange={(e) => setSelectedMdcId(e.target.value)}
                          >
                            <option value="">-- Select MDC --</option>
                            {mdcPapers.map((p) => (
                              <option key={p.item_id} value={p.item_id}>
                                {p.code} - {p.name} ({p.credits} Credits)
                              </option>
                            ))}
                          </select>
                        </div>

                      </div>
                    );
                  })() : (
                    <div className="p-4 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                      Please select an offering department above to enable Minor 1, Minor 2, and MDC dropdowns.
                    </div>
                  )}
                </div>'''

new_junior_jsx = '''                {/* 2. Inter-Departmental Minors & MDC Cascading Stream Selection */}
                <div className="space-y-4 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                      2. External Stream Selection (Minor 1, Minor 2 & MDC)
                    </label>
                    <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                      3 Papers Required
                    </span>
                  </div>

                  {/* STREAM 1: MINOR 1 CASCADING SELECTOR */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>
                        Minor 1 Stream
                      </h4>
                      {selectedMinor1Id && (
                        <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 1: Offering Department
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMinor1DeptId}
                          onChange={(e) => handleMinor1DeptChange(e.target.value)}
                        >
                          <option value="">-- Select Department --</option>
                          {(modalConfig.minor_1_departments || modalConfig.eligible_departments || []).map((dept) => (
                            <option key={`m1-dept-${dept.department_id}`} value={dept.department_id}>
                              {dept.department_name} ({dept.department_code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 2: Minor 1 Subject
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMinor1DeptId || loadingM1Papers}
                          value={selectedMinor1Id}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val && val === selectedMinor2Id) {
                              alert("Minor 1 and Minor 2 cannot be the same subject.");
                              return;
                            }
                            setSelectedMinor1Id(val);
                          }}
                        >
                          <option value="">
                            {loadingM1Papers ? "Loading papers..." : !selectedMinor1DeptId ? "-- Choose Department First --" : "-- Select Minor 1 Subject --"}
                          </option>
                          {minor1Papers.map((p) => (
                            <option key={`m1-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code} - {p.name} ({p.credits} Cr)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* STREAM 2: MINOR 2 CASCADING SELECTOR */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-violet-500"></span>
                        Minor 2 Stream
                      </h4>
                      {selectedMinor2Id && (
                        <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 1: Offering Department
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMinor2DeptId}
                          onChange={(e) => handleMinor2DeptChange(e.target.value)}
                        >
                          <option value="">-- Select Department --</option>
                          {(modalConfig.minor_2_departments || modalConfig.eligible_departments || []).map((dept) => (
                            <option key={`m2-dept-${dept.department_id}`} value={dept.department_id}>
                              {dept.department_name} ({dept.department_code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 2: Minor 2 Subject
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMinor2DeptId || loadingM2Papers}
                          value={selectedMinor2Id}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val && val === selectedMinor1Id) {
                              alert("Minor 2 and Minor 1 cannot be the same subject.");
                              return;
                            }
                            setSelectedMinor2Id(val);
                          }}
                        >
                          <option value="">
                            {loadingM2Papers ? "Loading papers..." : !selectedMinor2DeptId ? "-- Choose Department First --" : "-- Select Minor 2 Subject --"}
                          </option>
                          {minor2Papers.map((p) => (
                            <option key={`m2-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code} - {p.name} ({p.credits} Cr)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* STREAM 3: MDC CASCADING SELECTOR */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                        Multidisciplinary Course (MDC) Stream
                      </h4>
                      {selectedMdcId && (
                        <span className="text-[10px] text-blue-600 font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 1: Offering Department
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMdcDeptId}
                          onChange={(e) => handleMdcDeptChange(e.target.value)}
                        >
                          <option value="">-- Select Department / Language --</option>
                          {(modalConfig.mdc_departments || modalConfig.eligible_departments || []).map((dept) => (
                            <option key={`mdc-dept-${dept.department_id}`} value={dept.department_id}>
                              {dept.department_name} ({dept.department_code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 2: MDC Subject
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMdcDeptId || loadingMdcPapers}
                          value={selectedMdcId}
                          onChange={(e) => setSelectedMdcId(e.target.value)}
                        >
                          <option value="">
                            {loadingMdcPapers ? "Loading papers..." : !selectedMdcDeptId ? "-- Choose Department First --" : "-- Select MDC Subject --"}
                          </option>
                          {mdcPapers.map((p) => (
                            <option key={`mdc-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code} - {p.name} ({p.credits} Cr)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>'''

assert old_junior_jsx in text, "old_junior_jsx not found in CourseRegistration.jsx!"
text = text.replace(old_junior_jsx, new_junior_jsx, 1)

with open('frontend/src/pages/class_teacher/student/CourseRegistration.jsx', 'w', encoding='utf-8') as f:
    f.write(text)

print("Successfully patched CourseRegistration.jsx")

