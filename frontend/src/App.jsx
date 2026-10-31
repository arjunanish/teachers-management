import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';

// Auth Pages
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';

// Dashboards & Portals
import AdminDashboard from './pages/AdminDashboard';
import AdminPortal from './pages/admin/AdminPortal';
import StudentDashboard from './pages/StudentDashboard';

// HOD Layout & Main Hub
import HodLayout from './layouts/HodLayout';
import HodDashboard from './pages/hod/HodDashboard';
import HodCollegeBasket from './pages/hod/HodCollegeBasket';
import HodStudents from './pages/hod/HodStudents';
import HodPendingApprovals from './pages/hod/HodPendingApprovals';
import HodAnnouncements from './pages/hod/HodAnnouncements';
import HodTimetable from './pages/hod/HodTimetable';

// Modular HOD Faculty Pages
import HodFaculty from './pages/hod/HodFaculty';
import FacultyManagementHub from './pages/hod/faculty/FacultyManagementHub';
import TeachersProfiles from './pages/hod/faculty/TeachersProfiles';
import WorkloadManagement from './pages/hod/faculty/WorkloadManagement';
import ClassTeacherAssignment from './pages/hod/faculty/ClassTeacherAssignment';
import LeaveManagement from './pages/hod/faculty/LeaveManagement';
import HodSubjectAllocation from './pages/hod/HodSubjectAllocation';
import TeacherNotes from './pages/teacher/TeacherNotes';

// Teacher Layout & Pages
import TeacherLayout from './layouts/TeacherLayout';
import TeacherDashboard from './pages/teacher/TeacherDashboard';
import MySubjectClasses from './pages/teacher/MySubjectClasses';
import TeacherAttendance from './pages/teacher/TeacherAttendance';
import TeacherTimetable from './pages/teacher/TeacherTimetable';
import TeacherStudents from './pages/teacher/TeacherStudents';
import TeacherApprovals from './pages/teacher/TeacherApprovals';
import TeacherMarks from './pages/teacher/TeacherMarks';
import TeacherSettings from './pages/teacher/TeacherSettings';
import TeacherNotices from './pages/teacher/TeacherNotices';
import TeacherProfile from './pages/teacher/TeacherProfile';
import TeacherFine from './pages/teacher/TeacherFine';
import CourseRegistration from './pages/teacher/CourseRegistration';

// Principal Portal Layout & Pages
import PrincipalLayout from './layouts/PrincipalLayout';
import PrincipalDashboard from './pages/principal/PrincipalDashboard';
import PrincipalHODs from './pages/principal/PrincipalHODs';
<Route path="notes" element={<TeacherNotes />} />

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Auth Routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />

          {/* Institutional Admin Scope */}
          <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
            <Route path="/admin/dashboard" element={<AdminDashboard />} />
            <Route path="/admin/portal" element={<AdminPortal />} />
          </Route>

          {/* Department Head (HOD) Nested Scope */}
          <Route element={<ProtectedRoute allowedRoles={['HOD']} />}>
            <Route path="/hod" element={<HodLayout />}>
              <Route index element={<Navigate to="/hod/dashboard" replace />} />
              <Route path="dashboard" element={<HodDashboard />} />
              <Route path="college-basket" element={<HodCollegeBasket />} />
              <Route path="students" element={<HodStudents />} />

              {/* Modular Faculty Section with Sub-Routes */}
              <Route path="faculty" element={<HodFaculty />}>
                <Route index element={<FacultyManagementHub />} />
                <Route path="profiles" element={<TeachersProfiles />} />
                <Route path="workload" element={<WorkloadManagement />} />
                <Route path="subject-allocation" element={<HodSubjectAllocation />} />
                <Route path="class-teacher" element={<ClassTeacherAssignment />} />
                <Route path="leave" element={<LeaveManagement />} />
              </Route>

              <Route path="pending-approvals" element={<HodPendingApprovals />} />
              <Route path="announcements" element={<HodAnnouncements />} />
              <Route path="timetable" element={<HodTimetable />} />
            </Route>
          </Route>

          {/* Faculty / Teacher Nested Scope */}
          <Route element={<ProtectedRoute allowedRoles={['TEACHER']} />}>
            <Route path="/teacher" element={<TeacherLayout />}>
              <Route index element={<Navigate to="/teacher/dashboard" replace />} />
              <Route path="dashboard" element={<TeacherDashboard />} />
              <Route path="my-subject-classes" element={<MySubjectClasses />} />
              <Route path="attendance" element={<TeacherAttendance />} />
              <Route path="timetable" element={<TeacherTimetable />} />
              <Route path="students" element={<TeacherStudents />} />
              <Route path="approvals" element={<TeacherApprovals />} />
              <Route path="marks" element={<TeacherMarks />} />
              <Route path="settings" element={<TeacherSettings />} />
          <Route path="notices" element={<TeacherNotices />} />
          <Route path="profile" element={<TeacherProfile />} />
          <Route path="fine" element={<TeacherFine />} />
          <Route path="course-registration" element={<CourseRegistration />} />
            </Route>
          </Route>
    
          {/* Principal Scope */}
          <Route element={<ProtectedRoute allowedRoles={['PRINCIPAL']} />}>
            <Route path="/principal" element={<PrincipalLayout />}>
              <Route index element={<Navigate to="/principal/dashboard" replace />} />
              <Route path="dashboard" element={<PrincipalDashboard />} />
              <Route path="hods" element={<PrincipalHODs />} />
            </Route>
          </Route>

          {/* Student Scope */}
          <Route element={<ProtectedRoute allowedRoles={['STUDENT']} />}>
            <Route path="/student/dashboard" element={<StudentDashboard />} />
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}