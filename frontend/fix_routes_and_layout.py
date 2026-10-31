from pathlib import Path

# 1. Update TeacherLayout.jsx navigation paths
p_tl = Path("src/layouts/TeacherLayout.jsx")
if p_tl.exists():
    tl_code = p_tl.read_text(encoding="utf-8")
    # Fix profile path in navItems
    tl_code = tl_code.replace("{ name: 'Profile', path: '/teacher/settings', icon: User }", "{ name: 'Profile', path: '/teacher/profile', icon: User }")
    tl_code = tl_code.replace("to=\"/teacher/settings\" className=\"flex items-center gap-2.5 p-2 rounded-xl bg-black/15", "to=\"/teacher/profile\" className=\"flex items-center gap-2.5 p-2 rounded-xl bg-black/15")
    p_tl.write_text(tl_code, encoding="utf-8")
    print("1. Updated TeacherLayout.jsx (Profile path set to /teacher/profile)")

# 2. Update App.jsx to register /teacher/notices and /teacher/profile
p_app = Path("src/App.jsx")
if p_app.exists():
    app_code = p_app.read_text(encoding="utf-8")
    
    # Add imports if missing
    if "TeacherNotices" not in app_code:
        import_marker = "import TeacherSettings from './pages/teacher/TeacherSettings';"
        replacement = "import TeacherSettings from './pages/teacher/TeacherSettings';\nimport TeacherNotices from './pages/teacher/TeacherNotices';\nimport TeacherProfile from './pages/teacher/TeacherProfile';"
        app_code = app_code.replace(import_marker, replacement)
    
    # Add routes under /teacher
    if 'path="notices"' not in app_code:
        route_marker = '<Route path="settings" element={<TeacherSettings />} />'
        route_replacement = '<Route path="settings" element={<TeacherSettings />} />\n          <Route path="notices" element={<TeacherNotices />} />\n          <Route path="profile" element={<TeacherProfile />} />'
        app_code = app_code.replace(route_marker, route_replacement)
        
    p_app.write_text(app_code, encoding="utf-8")
    print("2. Updated App.jsx (Added TeacherNotices & TeacherProfile routes)")

print("Routes and layout successfully synchronized!")
