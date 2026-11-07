file_path = 'frontend/src/pages/hod/HodSubjectAllocation.jsx'
with open(file_path, 'r', encoding='utf-8') as f:
    code = f.read()

# 1. Add Globe icon to imports
if 'Globe,' not in code and 'Globe ' not in code:
    code = code.replace("  Users, \n", "  Users, \n  Globe, \n", 1)
    print("Added Globe to imports.")

# 2. Add state variables for cross department faculty
old_state = "  // Faculty Directory & Dropdown State\n  const [facultyList, setFacultyList] = useState([]);"
new_state = """  // Faculty Directory & Dropdown State
  const [facultyList, setFacultyList] = useState([]);
  const [crossFacultyList, setCrossFacultyList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [dropdownTab, setDropdownTab] = useState('OWN_DEPT'); // 'OWN_DEPT' | 'CROSS_DEPT'
  const [selectedExternalDept, setSelectedExternalDept] = useState('ALL');"""

if old_state in code:
    code = code.replace(old_state, new_state, 1)
    print("Added cross department state variables.")

# 3. Update loadInitialData to fetch cross-department faculty and departments
old_load = """      const [structureRes, teachersRes] = await Promise.all([
        hodService.getSavedStructure(),
        hodService.getFacultyProfiles()
      ]);"""

new_load = """      const [structureRes, teachersRes, crossTeachersRes, deptsRes] = await Promise.all([
        hodService.getSavedStructure(),
        hodService.getFacultyProfiles(),
        hodService.getCrossDepartmentFaculty().catch(() => []),
        hodService.getDepartmentsList().catch(() => [])
      ]);"""

if old_load in code:
    code = code.replace(old_load, new_load, 1)
    print("Updated loadInitialData API calls.")

# 4. Format cross-department faculty in loadInitialData
old_format_end = "      setFacultyList(formattedTeachers);"
new_format_end = """      setFacultyList(formattedTeachers);

      const rawCrossTeachers = Array.isArray(crossTeachersRes) ? crossTeachersRes : crossTeachersRes?.results || [];
      const formattedCrossTeachers = rawCrossTeachers.map(t => {
        const rawName = t.raw_name || t.name || 'Faculty Member';
        return {
          id: t.id,
          name: t.name || rawName,
          raw_name: rawName,
          initials: getInitials(rawName),
          designation: t.designation || 'Faculty Member',
          department: t.department_name || t.department?.name || 'Department',
          department_id: t.department_id,
          department_code: t.department_code,
          is_hod: Boolean(t.is_hod),
          is_cross_department: true,
          active_subjects_count: t.active_subjects_count || 0
        };
      });
      setCrossFacultyList(formattedCrossTeachers);
      setDepartmentsList(Array.isArray(deptsRes) ? deptsRes : []);"""

if old_format_end in code:
    code = code.replace(old_format_end, new_format_end, 1)
    print("Added formatting for crossFacultyList and departmentsList.")

# 5. Update assignedTeacher resolution to look in both lists
old_assigned_lookup = "const assignedTeacher = facultyList.find(f => f.id === facultyAssignments[sub.basket_item_id]);"
new_assigned_lookup = "const assignedTeacher = facultyList.find(f => String(f.id) === String(facultyAssignments[sub.basket_item_id])) || crossFacultyList.find(f => String(f.id) === String(facultyAssignments[sub.basket_item_id]));"

if old_assigned_lookup in code:
    code = code.replace(old_assigned_lookup, new_assigned_lookup, 1)
    print("Updated assignedTeacher lookup.")

# 6. Update display of assigned teacher with external badge
old_assigned_jsx = """                                  <span className="font-bold text-slate-800 truncate text-xs">
                                    {assignedTeacher.name}
                                  </span>"""

new_assigned_jsx = """                                  <span className="font-bold text-slate-800 truncate text-xs">
                                    {assignedTeacher.name}
                                  </span>
                                  {(assignedTeacher.is_cross_department || (assignedTeacher.department && assignedTeacher.department !== (departmentInfo?.name || 'Department'))) && (
                                    <span className="shrink-0 px-1.5 py-0.5 rounded text-[8.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                      External ({assignedTeacher.department_code || assignedTeacher.department?.replace(/^Department of\\s+/i, '')})
                                    </span>
                                  )}"""

if old_assigned_jsx in code:
    code = code.replace(old_assigned_jsx, new_assigned_jsx, 1)
    print("Updated assigned teacher JSX with external badge.")

# 7. Update dropdown container and list with tabs and department filter
old_dropdown_block = """                          {isDropdownOpen && (
                            <div 
                              ref={dropdownRef}
                              className="absolute left-4 top-full mt-1.5 w-84 bg-white border border-slate-100 rounded-2xl shadow-xl z-50 p-2 space-y-1 animate-scaleIn"
                            >
                              <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
                                <Search className="w-3.5 h-3.5" />
                                <input
                                  type="text"
                                  placeholder="Type faculty name..."
                                  value={facultySearchQuery}
                                  onChange={(e) => setFacultySearchQuery(e.target.value)}
                                  className="w-full bg-transparent outline-none text-xs text-slate-800 placeholder-slate-400"
                                  autoFocus
                                />
                              </div>
                              <div className="max-h-56 overflow-y-auto space-y-0.5 pt-1">
                                {facultyList
                                  .filter(f => !facultySearchQuery.trim() || f.name.toLowerCase().includes(facultySearchQuery.toLowerCase()))
                                  .map((teacher) => (
                                    <div
                                      key={`fac-opt-${teacher.id}`}
                                      onClick={() => handleFacultySelect(sub.basket_item_id, teacher.id)}
                                      className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-50 cursor-pointer transition"
                                    >
                                      <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                                        {teacher.initials}
                                      </div>
                                      <div className="min-w-0">
                                        <p className="font-bold text-slate-800 text-xs truncate">{teacher.name}</p>
                                        <p className="text-[10px] text-slate-400 leading-tight">
                                          Handling {teacher.active_subjects_count || 0} subjects · {teacher.designation}
                                        </p>
                                      </div>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          )}"""

new_dropdown_block = """                          {isDropdownOpen && (
                            <div 
                              ref={dropdownRef}
                              className="absolute left-4 top-full mt-1.5 w-92 bg-white border border-slate-100 rounded-2xl shadow-xl z-50 p-2 space-y-1.5 animate-scaleIn"
                            >
                              {/* Scope Switcher: Own Department vs Choose Another Department Faculty */}
                              <div className="flex border-b border-slate-100 text-[11px] font-bold p-0.5 bg-slate-50 rounded-xl">
                                <button
                                  type="button"
                                  onClick={() => setDropdownTab('OWN_DEPT')}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                    dropdownTab === 'OWN_DEPT' 
                                      ? 'bg-white text-teal-800 shadow-2xs' 
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  <Users className="w-3 h-3 text-teal-600" />
                                  <span>{departmentInfo?.code || 'My'} Faculty ({facultyList.length})</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDropdownTab('CROSS_DEPT')}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                    dropdownTab === 'CROSS_DEPT' 
                                      ? 'bg-white text-purple-800 shadow-2xs' 
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  <Globe className="w-3 h-3 text-purple-600" />
                                  <span>Choose Other Dept</span>
                                </button>
                              </div>

                              {dropdownTab === 'CROSS_DEPT' && (
                                <div className="px-1 pt-0.5">
                                  <select
                                    value={selectedExternalDept}
                                    onChange={(e) => setSelectedExternalDept(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-200 rounded-xl text-[11px] p-1.5 font-medium text-slate-700 outline-none"
                                  >
                                    <option value="ALL">All External Departments ({crossFacultyList.length} faculty)</option>
                                    {departmentsList
                                      .filter(d => String(d.id) !== String(departmentInfo?.id))
                                      .map(d => (
                                        <option key={d.id} value={d.id}>{d.name} ({d.faculty_count} faculty)</option>
                                      ))}
                                  </select>
                                </div>
                              )}

                              <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
                                <Search className="w-3.5 h-3.5 text-slate-400" />
                                <input
                                  type="text"
                                  placeholder={dropdownTab === 'OWN_DEPT' ? "Type faculty name..." : "Search external faculty name..."}
                                  value={facultySearchQuery}
                                  onChange={(e) => setFacultySearchQuery(e.target.value)}
                                  className="w-full bg-transparent outline-none text-xs text-slate-800 placeholder-slate-400"
                                  autoFocus
                                />
                              </div>

                              <div className="max-h-56 overflow-y-auto space-y-0.5 pt-1">
                                {(dropdownTab === 'OWN_DEPT' ? facultyList : crossFacultyList)
                                  .filter(f => {
                                    if (dropdownTab === 'CROSS_DEPT' && selectedExternalDept !== 'ALL') {
                                      if (String(f.department_id) !== String(selectedExternalDept)) return false;
                                    }
                                    if (!facultySearchQuery.trim()) return true;
                                    const q = facultySearchQuery.toLowerCase();
                                    return (
                                      f.name?.toLowerCase().includes(q) ||
                                      f.raw_name?.toLowerCase().includes(q) ||
                                      f.department?.toLowerCase().includes(q)
                                    );
                                  })
                                  .map((teacher) => (
                                    <div
                                      key={`fac-opt-${teacher.id}`}
                                      onClick={() => handleFacultySelect(sub.basket_item_id, teacher.id)}
                                      className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-50 cursor-pointer transition"
                                    >
                                      <div className={`w-6 h-6 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 ${
                                        dropdownTab === 'CROSS_DEPT' 
                                          ? 'bg-purple-100 text-purple-900' 
                                          : 'bg-[#9de0d8] text-teal-900'
                                      }`}>
                                        {teacher.initials}
                                      </div>
                                      <div className="min-w-0">
                                        <p className="font-bold text-slate-800 text-xs truncate flex items-center gap-1.5">
                                          <span>{teacher.name}</span>
                                          {dropdownTab === 'CROSS_DEPT' && (
                                            <span className="px-1.5 py-0.2 rounded text-[8.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                              {teacher.department_code || teacher.department?.replace(/^Department of\\s+/i, '')}
                                            </span>
                                          )}
                                        </p>
                                        <p className="text-[10px] text-slate-400 leading-tight">
                                          Handling {teacher.active_subjects_count || 0} subjects · {teacher.designation}
                                        </p>
                                      </div>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          )}"""

if old_dropdown_block in code:
    code = code.replace(old_dropdown_block, new_dropdown_block, 1)
    print("Updated dropdown block with cross-department tabs and search.")
else:
    print("Warning: old_dropdown_block not matched.")

# 8. Update ALL_ALLOCATIONS table row to show external badge and approval status
old_alloc_row = """                            <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                              {getInitials(a.teacher_name)}
                            </div>
                            <span className="font-bold text-teal-800 text-xs">{a.teacher_name}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <span className="inline-block px-2.5 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[10px] font-bold">
                            Active
                          </span>
                        </td>"""

new_alloc_row = """                            <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                              {getInitials(a.teacher_name)}
                            </div>
                            <div className="flex flex-col">
                              <span className="font-bold text-teal-800 text-xs">{a.teacher_name}</span>
                              {a.is_cross_department && (
                                <span className="inline-block text-[9px] font-bold text-purple-700">
                                  External ({a.teacher_department})
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <div className="flex flex-col items-end gap-0.5">
                            <span className="inline-block px-2.5 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[10px] font-bold">
                              Active
                            </span>
                            {a.is_cross_department && a.approval_status && (
                              <span className="text-[9px] font-bold text-purple-600">
                                {a.approval_status}
                              </span>
                            )}
                          </div>
                        </td>"""

if old_alloc_row in code:
    code = code.replace(old_alloc_row, new_alloc_row, 1)
    print("Updated ALL_ALLOCATIONS table row.")
else:
    print("Warning: old_alloc_row not matched.")

with open(file_path, 'w', encoding='utf-8', newline='') as f:
    f.write(code)

print("Saved HodSubjectAllocation.jsx")

