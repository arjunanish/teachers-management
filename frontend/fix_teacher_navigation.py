import re
from pathlib import Path

# 1. Fix TeacherLayout.jsx
tl_path = Path("src/layouts/TeacherLayout.jsx")
if tl_path.exists():
    content = tl_path.read_text(encoding="utf-8")
    old_content = content
    
    # Fix Profile path in navItems array
    content = re.sub(
        r"\{\s*name:\s*['\"]Profile['\"],\s*path:\s*['\"][^'\"]+['\"]",
        "{ name: 'Profile', path: '/teacher/profile'",
        content
    )
    
    # Fix bottom profile pill link
    content = re.sub(
        r'to=["\']/teacher/settings["\'](\s+className=["\'][^"\']*rounded)',
        r'to="/teacher/profile"\1',
        content
    )
    
    if content != old_content:
        tl_path.write_text(content, encoding="utf-8")
        print("1. [SUCCESS] TeacherLayout.jsx updated: Profile now routes to /teacher/profile")
    else:
        print("1. [CHECK] TeacherLayout.jsx already has /teacher/profile or path pattern matched.")

# 2. Fix App.jsx
app_path = Path("src/App.jsx")
if app_path.exists():
    content = app_path.read_text(encoding="utf-8")
    old_content = content
    
    # Ensure imports are present
    imports_to_add = []
    if "TeacherNotices" not in content:
        imports_to_add.append("import TeacherNotices from './pages/teacher/TeacherNotices';")
    if "TeacherProfile" not in content:
        imports_to_add.append("import TeacherProfile from './pages/teacher/TeacherProfile';")
        
    if imports_to_add:
        settings_import_regex = r"(import\s+TeacherSettings\s+from\s+['\"][^'\"]+['\"];?)"
        if re.search(settings_import_regex, content):
            content = re.sub(
                settings_import_regex,
                r"\1\n" + "\n".join(imports_to_add),
                content,
                count=1
            )
            print("2. [SUCCESS] Added TeacherNotices & TeacherProfile imports to App.jsx")

    # Add child routes inside /teacher route
    routes_to_add = []
    if 'path="notices"' not in content and "path='notices'" not in content:
        routes_to_add.append('<Route path="notices" element={<TeacherNotices />} />')
    if 'path="profile"' not in content and "path='profile'" not in content:
        routes_to_add.append('<Route path="profile" element={<TeacherProfile />} />')
        
    if routes_to_add:
        settings_route_regex = r"(<Route\s+path=[\"']settings[\"']\s+element=\{<TeacherSettings\s*\/>\}\s*\/>)"
        if re.search(settings_route_regex, content):
            content = re.sub(
                settings_route_regex,
                r"\1\n          " + "\n          ".join(routes_to_add),
                content,
                count=1
            )
            print(f"3. [SUCCESS] Added routes to App.jsx: {routes_to_add}")
            
    if content != old_content:
        app_path.write_text(content, encoding="utf-8")
        print("4. [SUCCESS] App.jsx successfully updated and saved!")
    else:
        print("4. [CHECK] App.jsx already contains these routes.")

# 3. Check component files presence
tp_file = Path("src/pages/teacher/TeacherProfile.jsx")
tn_file = Path("src/pages/teacher/TeacherNotices.jsx")
print(f"5. Component check -> TeacherNotices.jsx exists: {tn_file.exists()} | TeacherProfile.jsx exists: {tp_file.exists()}")
