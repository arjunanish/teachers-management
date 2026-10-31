from pathlib import Path

print("=== 1. App.jsx Routes ===")
p_app = Path("src/App.jsx")
if p_app.exists():
    for l in p_app.read_text(encoding="utf-8").splitlines():
        if any(k in l.lower() for k in ["teacher", "notice", "profile", "setting", "route"]):
            print("  ", l.strip())

print("\n=== 2. Teacher Sidebar / Layout Files ===")
for p in Path("src").glob("**/*.jsx"):
    if any(name in p.name.lower() for name in ["sidebar", "layout", "nav", "teacherlayout"]):
        content = p.read_text(encoding="utf-8", errors="ignore")
        if "notices" in content.lower() or "profile" in content.lower():
            print(f"\nFile: {p}")
            for l in content.splitlines():
                if any(k in l.lower() for k in ["notice", "profile", "logout", "settings", "path", "to:"]):
                    print("  ", l.strip())

print("\n=== 3. client.js Interceptor ===")
p_c = Path("src/api/client.js")
if p_c.exists():
    for l in p_c.read_text(encoding="utf-8").splitlines():
        if any(k in l for k in ["401", "sessionStorage", "window.location", "logout"]):
            print("  ", l.strip())
