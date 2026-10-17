import os
from pathlib import Path

print("=" * 80)
print("1. FRONTEND: HodPendingApprovals.jsx (Code Edit / Save Logic)")
print("=" * 80)

frontend_file = Path("D:/teachers_management/students_management/frontend/src/pages/hod/HodPendingApprovals.jsx")
if not frontend_file.exists():
    # Try relative path
    frontend_file = Path(__file__).resolve().parent.parent / "frontend" / "src" / "pages" / "hod" / "HodPendingApprovals.jsx"

if frontend_file.exists():
    lines = frontend_file.read_text(encoding='utf-8', errors='ignore').splitlines()
    for idx, line in enumerate(lines):
        if any(term in line for term in ['isEditingCode', 'cleanCode', 'handleSave', 'handleUpdate', 'department_code']):
            start = max(0, idx - 10)
            end = min(len(lines), idx + 35)
            print(f"--- Around line {idx + 1} ---")
            print("\n".join(lines[start:end]))
            break
else:
    print(f"File not found: {frontend_file}")

print("\n" + "=" * 80)
print("2. BACKEND: accounts/views.py (Lines 185 to 240)")
print("=" * 80)

backend_file = Path("accounts/views.py")
if backend_file.exists():
    lines = backend_file.read_text(encoding='utf-8', errors='ignore').splitlines()
    print("\n".join(lines[184:240]))
else:
    print(f"File not found: {backend_file}")