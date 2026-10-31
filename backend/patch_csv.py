from pathlib import Path
import re

p = Path('../frontend/src/pages/teacher/StudentDirectory.jsx')
text = p.read_text(encoding='utf-8')

pattern = r"const rows = filteredStudents\.map\(\(s\) => \[[\s\S]*?s\.has_shortage \? 'At Risk' : 'Good Standing'\s*\]\);"

replacement = """const rows = filteredStudents.map((s) => [
      s.roll_number || 'N/A',
      s.admission_number || 'N/A',
      `"${(s.full_name || 'N/A').replace(/"/g, '""')}"`,
      s.email || 'N/A',
      s.phone || 'N/A',
      `${s.attendance_percentage ?? 0}%`,
      s.has_shortage ? 'At Risk' : 'Good Standing'
    ]);"""

if re.search(pattern, text):
    new_text = re.sub(pattern, lambda m: replacement, text, count=1)
    p.write_text(new_text, encoding='utf-8')
    print("SUCCESS: Null-safe CSV fallbacks applied to StudentDirectory.jsx!")
else:
    print("Pattern not found. Checking current rows definition:")
    for line in text.splitlines():
        if any(k in line for k in ['filteredStudents.map', 'attendance_percentage']):
            print("  ", line.strip())