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
import TeacherDashboard from './pages/TeacherDashboard';
import StudentDashboard from './pages/StudentDashboard';

// HOD Portal Layout & Pages
import HodLayout from './layouts/HodLayout';
import HodDashboard from './pages/hod/HodDashboard';
import HodFaculty from './pages/hod/HodFaculty';
import HodStudents from './pages/hod/HodStudents';
import HodPendingApprovals from './pages/hod/HodPendingApprovals';
import HodAnnouncements from './pages/hod/HodAnnouncements';
import HodCollegeBasket from './pages/hod/HodCollegeBasket';

// Principal Portal Layout & Pages
import PrincipalLayout from './layouts/PrincipalLayout';
import PrincipalDashboard from './pages/principal/PrincipalDashboard';
import PrincipalHODs from './pages/principal/PrincipalHODs';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Auth Routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />

          {/* Institutional System Admin Scope */}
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
              <Route path="faculty" element={<HodFaculty />} />
              <Route path="pending-approvals" element={<HodPendingApprovals />} />
              <Route path="announcements" element={<HodAnnouncements />} />
            </Route>
          </Route>

          {/* Faculty / Teacher Scope */}
          <Route element={<ProtectedRoute allowedRoles={['TEACHER']} />}>
            <Route path="/teacher/dashboard" element={<TeacherDashboard />} />
          </Route>

          {/* College Principal Scope */}
          <Route element={<ProtectedRoute allowedRoles={['PRINCIPAL']} />}>
            <Route path="/principal" element={<PrincipalLayout />}>
              <Route index element={<Navigate to="/principal/dashboard" replace />} />
              <Route path="dashboard" element={<PrincipalDashboard />} />
              <Route path="hods" element={<PrincipalHODs />} />
              {/* Backward compatibility fallback */}
              <Route path="portal" element={<Navigate to="/principal/dashboard" replace />} />
            </Route>
          </Route>

          {/* Student Scope */}
          <Route element={<ProtectedRoute allowedRoles={['STUDENT']} />}>
            <Route path="/student/dashboard" element={<StudentDashboard />} />
          </Route>

          {/* Wildcard Fallback */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}