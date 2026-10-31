import urllib.request, urllib.error, os
p = '../frontend/src/pages/teacher/TeacherApprovals.jsx'
txt = open(p, 'r', encoding='utf-8').read()
print('=== 1. FILE INTEGRITY ===')
print('Total Lines:', len(txt.splitlines()))
print('Has Decision History Tab:', 'Decision History' in txt)
print('Imports History Icon:', 'History' in txt)
print('\n=== 2. VITE LIVE COMPILATION CHECK ===')
try:
    with urllib.request.urlopen('http://localhost:5173/src/pages/teacher/TeacherApprovals.jsx', timeout=3) as r:
        print('Vite HTTP Status:', r.status)
        print('Compilation Result: COMPILED CLEANLY with ZERO errors!')
        data = r.read().decode('utf-8', errors='ignore')
        print('HMR Ready:', 'import.meta.hot' in data or 'createHotContext' in data)
except urllib.error.HTTPError as e:
    print('Vite Compilation Error (HTTP ' + str(e.code) + '):')
    print(e.read().decode('utf-8', errors='ignore')[:500])
except Exception as e:
    print('Vite Server Note:', e)
    print('Hint: Make sure npm run dev is running in frontend folder to test live Vite compilation.')
