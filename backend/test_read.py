with open("D:/teachers_management/students_management/frontend/src/api/hodService.js", "r", encoding="utf-8") as f:
    for line in f:
        if any(w in line.lower() for w in ["pending", "approval", "code", "teacher", "faculty"]):
            print(line.strip())