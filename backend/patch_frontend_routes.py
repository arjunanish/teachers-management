import sys
from pathlib import Path

backend_dir = Path(__file__).resolve().parent
frontend_dir = backend_dir.parent / 'frontend' / 'src'

app_path = frontend_dir / 'App.jsx'
layout_path = frontend_dir / 'layouts' / 'TeacherLayout.jsx'

# 1. Update App.jsx
if app_path.exists():
    app_text = app_path.read_text(encoding='utf-8')
    
    # Add Import if not present
    if 'TeacherAttendance' not in app_text:
        target_imp = "import MySubjectClasses from './pages/teacher/MySubjectClasses';"
        new_imp = "import MySubjectClasses from './pages/teacher/MySubjectClasses';\nimport TeacherAttendance from './pages/teacher/TeacherAttendance';"
        if target_imp in app_text:
            app_text = app_text.replace(target_imp, new_imp)
        else:
            # Fallback to teacher imports
            app_text = "import TeacherAttendance from './pages/teacher/TeacherAttendance';\n" + app_text

    # Add Route if not present
    if 'path="attendance"' not in app_text:
        target_route = '<Route path="my-subject-classes" element={<MySubjectClasses />} />'
        new_route = '<Route path="my-subject-classes" element={<MySubjectClasses />} />\n              <Route path="attendance" element={<TeacherAttendance />} />'
        if target_route in app_text:
            app_text = app_text.replace(target_route, new_route)

    app_path.write_text(app_text, encoding='utf-8')
    print("Successfully updated App.jsx with TeacherAttendance route!")
else:
    print(f"Error: Could not find {app_path}")

# 2. Update TeacherLayout.jsx
if layout_path.exists():
    layout_text = layout_path.read_text(encoding='utf-8')
    old_item = "{ name: 'Attendance', path: '/teacher/my-subject-classes', icon: CheckSquare }"
    new_item = "{ name: 'Attendance', path: '/teacher/attendance', icon: CheckSquare }"
    
    if old_item in layout_text:
        layout_text = layout_text.replace(old_item, new_item)
        layout_path.write_text(layout_text, encoding='utf-8')
        print("Successfully updated TeacherLayout.jsx attendance menu link!")
    elif '/teacher/attendance' in layout_text:
        print("TeacherLayout.jsx already points to /teacher/attendance!")
    else:
        print("Note: TeacherLayout.jsx attendance item structure might be slightly different.")
else:
    print(f"Error: Could not find {layout_path}")