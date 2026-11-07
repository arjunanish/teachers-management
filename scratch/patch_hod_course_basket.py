with open('frontend/src/pages/hod/curriculum/HodCourseBasket.jsx', 'r', encoding='utf-8') as f:
    text = f.read()

# 1. Add requiredCoursesCount state
old_state = '''  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedScheme, setSelectedScheme] = useState('');
  const [currentBasketId, setCurrentBasketId] = useState(null);'''

new_state = '''  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedScheme, setSelectedScheme] = useState('');
  const [currentBasketId, setCurrentBasketId] = useState(null);
  const [requiredCoursesCount, setRequiredCoursesCount] = useState(6);'''

assert old_state in text, "old_state not found!"
text = text.replace(old_state, new_state, 1)

# 2. Update fetchPoolSubjects to capture required_courses_count
old_fetch = '''      if (res && (res.subjects || res.items)) {
        setCurrentBasketId(res.id || null);'''

new_fetch = '''      if (res && (res.subjects || res.items)) {
        setCurrentBasketId(res.id || null);
        if (res.required_courses_count) {
          setRequiredCoursesCount(Number(res.required_courses_count) || 6);
        }'''

assert old_fetch in text, "old_fetch not found!"
text = text.replace(old_fetch, new_fetch, 1)

# 3. Update isFull and limit alert
old_limit = '''  const selectedCount = Object.keys(selectedCourseMap).length;
  const isFull = selectedCount === 6;

  const handleToggleSelectCourse = (course) => {
    const id = course.basket_item_id;

    if (swapTargetId) {
      handleCompleteSwap(course);
      return;
    }

    setSelectedCourseMap(prev => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        if (Object.keys(next).length >= 6) {
          alert('You have already selected 6 courses. Use "Swap" on any active course to substitute it.');
          return prev;
        }'''

new_limit = '''  const selectedCount = Object.keys(selectedCourseMap).length;
  const isFull = selectedCount === requiredCoursesCount;

  const handleToggleSelectCourse = (course) => {
    const id = course.basket_item_id;

    if (swapTargetId) {
      handleCompleteSwap(course);
      return;
    }

    setSelectedCourseMap(prev => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        if (Object.keys(next).length >= requiredCoursesCount) {
          alert(`You have already selected ${requiredCoursesCount} courses. Use "Swap" on any active course to substitute it.`);
          return prev;
        }'''

assert old_limit in text, "old_limit not found!"
text = text.replace(old_limit, new_limit, 1)

# 4. Update handleSaveCourseBasket validation
old_save = '''  const handleSaveCourseBasket = async () => {
    if (selectedCount !== 6) {
      alert(`Please select exactly 6 subjects for this cohort package. Currently selected: ${selectedCount}`);
      return;
    }'''

new_save = '''  const handleSaveCourseBasket = async () => {
    if (selectedCount !== requiredCoursesCount) {
      alert(`Please select exactly ${requiredCoursesCount} subjects for this cohort package. Currently selected: ${selectedCount}`);
      return;
    }'''

assert old_save in text, "old_save not found!"
text = text.replace(old_save, new_save, 1)

# 5. Update UI counter
old_counter = '''              {selectedCount} of 6 Subjects Selected {isFull ? '✓' : ''}'''

new_counter = '''              Selected: {selectedCount} / {requiredCoursesCount} {isFull ? '✓' : ''}'''

assert old_counter in text, "old_counter not found!"
text = text.replace(old_counter, new_counter, 1)

# 6. Disable unselected checkboxes once isFull
old_item_render = '''              filteredPool.map(course => {
                const isSelected = Boolean(selectedCourseMap[course.basket_item_id]);
                const activePaperType = selectedCourseMap[course.basket_item_id]?.paper_type || course.paper_type || 'CORE';

                return (
                  <div
                    key={course.basket_item_id}
                    onClick={() => handleToggleSelectCourse(course)}
                    className={`p-3 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-teal-50/60 border-[#085447]'
                        : swapTargetId
                          ? 'bg-white border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/30'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}'''

new_item_render = '''              filteredPool.map(course => {
                const isSelected = Boolean(selectedCourseMap[course.basket_item_id]);
                const activePaperType = selectedCourseMap[course.basket_item_id]?.paper_type || course.paper_type || 'CORE';
                const canSelect = isSelected || Boolean(swapTargetId) || !isFull;

                return (
                  <div
                    key={course.basket_item_id}
                    onClick={() => {
                      if (canSelect) {
                        handleToggleSelectCourse(course);
                      }
                    }}
                    className={`p-3 rounded-2xl border transition flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-teal-50/60 border-[#085447] cursor-pointer'
                        : swapTargetId
                          ? 'bg-white border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer'
                          : isFull
                            ? 'bg-slate-50/50 border-slate-200 opacity-50 cursor-not-allowed'
                            : 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
                    }`}'''

assert old_item_render in text, "old_item_render not found!"
text = text.replace(old_item_render, new_item_render, 1)

with open('frontend/src/pages/hod/curriculum/HodCourseBasket.jsx', 'w', encoding='utf-8') as f:
    f.write(text)

print("Successfully patched HodCourseBasket.jsx")
