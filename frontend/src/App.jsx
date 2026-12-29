import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useHodStream } from './context/HodStreamContext';
import ProtectedRoute from './components/ProtectedRoute';

// Auth Pages
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import Unauthorized from './pages/Unauthorized';

// Admin Layout & Pages
import AdminLayout from './layouts/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import SemesterBatchManagement from './pages/admin/SemesterBatchManagement';

// Student Portal Layout & Modular Pages
import StudentLayout from './layouts/StudentLayout';
import StudentDashboard from './pages/students/StudentDashboard';
import StudentAttendance from './pages/students/StudentAttendance';
import StudentMarks from './pages/students/StudentMarks';
import StudentTimetable from './pages/students/StudentTimetable';
import StudentCourseRegistration from './pages/students/StudentCourseRegistration';
import {
  StudentProfile,
  StudentProgressReport,
  StudentDisciplinary,
  StudentNotes,
} from './pages/students/StudentOtherPages';
import StudentNotices from './pages/students/StudentNotices';

// HOD Layout & Main Hub
import HodLayout from './layouts/HodLayout';
import HodDashboard from './pages/hod/HodDashboard';
import HodProfile from './pages/hod/HodProfile';
import HodRoleChooser from './pages/hod/HodRoleChooser';
import HodCollegeBasket from './pages/hod/HodCollegeBasket';
import HodCourseBasket from './pages/hod/curriculum/HodCourseBasket';
import HodPendingApprovals from './pages/hod/HodPendingApprovals';
import HodAnnouncements from './pages/hod/HodAnnouncements';
import HodTimetable from './pages/hod/HodTimetable';

// Modular HOD Students Pages
import HodStudents from './pages/hod/students/HodStudents';
import HodStudentAttendance from './pages/hod/students/HodStudentAttendance';
import HodStudentCourseRegistration from './pages/hod/students/HodStudentCourseRegistration';
import HodStudentDisciplinary from './pages/hod/students/HodStudentDisciplinary';
import HodStudentExternalInterDept from './pages/hod/students/HodStudentExternalInterDept';
import HodStudentInternals from './pages/hod/students/HodStudentInternals';
import HodStudentNotes from './pages/hod/students/HodStudentNotes';
import HodStudentProfile from './pages/hod/students/HodStudentProfile';
import HodStudentProgressReport from './pages/hod/students/HodStudentProgressReport';
import HodStudentResults from './pages/hod/students/HodStudentResults';
import HodInterDeptStudents from './pages/hod/HodInterDeptStudents';

// Modular HOD Faculty Pages
import HodFaculty from './pages/hod/HodFaculty';
import FacultyManagementHub from './pages/hod/faculty/FacultyManagementHub';
import TeachersProfiles from './pages/hod/faculty/TeachersProfiles';
import WorkloadManagement from './pages/hod/faculty/WorkloadManagement';
import ClassTeacherAssignment from './pages/hod/faculty/ClassTeacherAssignment';
import LeaveManagement from './pages/hod/LeaveManagement';
import HodSubjectAllocation from './pages/hod/HodSubjectAllocation';

// Class Teacher Layout & Direct Module Pages (src/pages/class_teacher/)
import TeacherLayout from './layouts/TeacherLayout';
import TeacherDashboard from './pages/class_teacher/TeacherDashboard';
import MySubjectClasses from './pages/class_teacher/MySubjectClasses';
import TeacherApprovals from './pages/class_teacher/TeacherApprovals';
import TeacherFine from './pages/class_teacher/TeacherFine';
import TeacherNotices from './pages/class_teacher/TeacherNotices';
import TeacherProfile from './pages/class_teacher/TeacherProfile';
import TeacherSettings from './pages/class_teacher/TeacherSettings';
import TeacherTimetable from './pages/class_teacher/TeacherTimetable';

// Student Sub-Module Pages (src/pages/class_teacher/student/)
import TeacherStudents from './pages/class_teacher/student/TeacherStudents';
import TeacherAttendance from './pages/class_teacher/student/TeacherAttendance';
import TeacherMarks from './pages/class_teacher/student/TeacherMarks';
import CourseRegistration from './pages/class_teacher/student/CourseRegistration';
import TeacherNotes from './pages/class_teacher/student/TeacherNotes';
import TeacherProgressReport from './pages/class_teacher/student/TeacherProgressReport';

// Subject Teacher Layout & Pages (src/layouts/ & src/pages/subject_teacher/)
import SubjectTeacherLayout from './layouts/SubjectTeacherLayout';
import SubjectTeacherDashboard from './pages/subject_teacher/SubjectTeacherDashboard';
import SubjectTeacherAttendance from './pages/subject_teacher/SubjectTeacherAttendance';
import SubjectTeacherClasses from './pages/subject_teacher/SubjectTeacherClasses';
import SubjectTeacherLeaveRequest from './pages/subject_teacher/LeaveRequest';
import SubjectTeacherTimetable from './pages/subject_teacher/SubjectTeacherTimetable';
import SubjectTeacherNotices from './pages/subject_teacher/SubjectTeacherNotices';
import SubjectTeacherProfile from './pages/subject_teacher/SubjectTeacherProfile';
import TeacherRoleChooser from './pages/subject_teacher/TeacherRoleChooser';

// Subject Teacher Students Sub-Module Pages (src/pages/subject_teacher/students/)
import SubjectTeacherClassList from './pages/subject_teacher/students/ClassList';
import SubjectTeacherInternalMarks from './pages/subject_teacher/students/InternalMarks';
import SubjectTeacherAssignments from './pages/subject_teacher/students/Assignments';
import SubjectTeacherTermResults from './pages/subject_teacher/students/TermResults';
import SubjectTeacherCourseNotes from './pages/subject_teacher/students/CourseNotes';
import SubjectTeacherUniversityPractical from './pages/subject_teacher/students/UniversityPractical';

// Principal Portal Layout & Pages
import PrincipalLayout from './layouts/PrincipalLayout';
import PrincipalDashboard from './pages/principal/PrincipalDashboard';
import PrincipalHODs from './pages/principal/PrincipalHODs';
import PrincipalFacultyManagement from './pages/principal/PrincipalFacultyManagement';
import PrincipalStudentsManagement from './pages/principal/PrincipalStudentsManagement';
import PrincipalProgressReport from './pages/principal/PrincipalProgressReport';
import PrincipalTimetable from './pages/principal/PrincipalTimetable';
import PrincipalPendingApprovals from './pages/principal/PrincipalPendingApprovals';
import PrincipalNotices from './pages/principal/PrincipalNotices';
import PrincipalMessages from './pages/principal/PrincipalMessages';
import PrincipalProfile from './pages/principal/PrincipalProfile';

// Shared Role-Driven Substitutions & Log Book Views
import SubstitutionsView from './components/substitutions/SubstitutionsView';
import DigitalLogBookView from './components/logbook/DigitalLogBookView';
import ExternalOutgoingStudents from './pages/common/ExternalOutgoingStudents';
import LateMovementTracking from './pages/common/LateMovementTracking';
import FacultyParentMessages from './pages/common/FacultyParentMessages';

// Parent Portal Layout & Pages
import ParentsLayout from './layouts/ParentsLayout';
import ParentDashboard from './pages/parent/ParentDashboard';
import ParentStudentProfile from './pages/parent/ParentStudentProfile';
import ParentCourseSubjects from './pages/parent/ParentCourseSubjects';
import ParentAttendance from './pages/parent/ParentAttendance';
import ParentMarksResults from './pages/parent/ParentMarksResults';
import ParentTimetable from './pages/parent/ParentTimetable';
import ParentAnnouncements from './pages/parent/ParentAnnouncements';
import ParentTeacherCommunication from './pages/parent/ParentTeacherCommunication';
import ParentReportsDownloads from './pages/parent/ParentReportsDownloads';
import ParentProfile from './pages/parent/ParentProfile';

// PG / MBA Isolated Modules (Lazy-loaded to avoid breaking builds before file creation)
const MbaBasketSetup = lazy(() => import('./pages/pg/mba/hod/MbaBasketSetup'));
const MbaStudentSelection = lazy(() => import('./pages/pg/mba/student/MbaStudentSelection'));

function PgModuleFallback() {
  return (
    <div className="py-12 text-center text-xs font-semibold text-slate-500">
      Loading PG MBA module...
    </div>
  );
}

function SecondLanguageRestrictedGuard({ moduleName = 'Module', children }) {
  const { isSecondLanguageDept, classTeacherDisabled } = useHodStream();
  const { user } = useAuth();
  const navigate = useNavigate();
  if (
    isSecondLanguageDept ||
    classTeacherDisabled ||
    user?.is_second_language_department ||
    user?.class_teacher_disabled
  ) {
    return (
      <div className="max-w-2xl mx-auto mt-10 bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3 shadow-2xs">
        <p className="text-[11px] font-extrabold text-[#107b70] uppercase tracking-wider">
          Other Language Department Scope
        </p>
        <h2 className="text-xl font-black text-slate-900">
          {moduleName} is Disabled for Language Departments
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          Second Language HOD accounts manage Sem 1–3 language offerings, Faculty &amp; Substitutions, Log Book, Timetable (Sem 1–3), Pending Approvals, and Announcements, and use Subject Teacher mode for attendance and marks entry.
        </p>
        <div className="pt-2 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/hod/dashboard')}
            className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer"
          >
            Back to HOD Dashboard
          </button>
          <button
            type="button"
            onClick={() => navigate('/subject-teacher/dashboard')}
            className="px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-xs font-bold cursor-pointer"
          >
            Open Subject Teacher Mode
          </button>
        </div>
      </div>
    );
  }
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<PgModuleFallback />}>
          <Routes>
            {/* Public Auth Routes */}
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/unauthorized" element={<Unauthorized />} />

            {/* Institutional Admin Scope */}
            <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
              <Route path="/admin/portal" element={<Navigate to="/admin/semester-control" replace />} />
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<Navigate to="/admin/semester-control" replace />} />
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="principals" element={<AdminDashboard />} />
                <Route path="semester-control" element={<SemesterBatchManagement />} />
                <Route path="batches" element={<Navigate to="/admin/semester-control" replace />} />
                <Route path="*" element={<Navigate to="/admin/semester-control" replace />} />
              </Route>
            </Route>

            {/* Department Head (HOD) Nested Scope */}
            <Route element={<ProtectedRoute allowedRoles={['HOD']} />}>
              <Route path="/hod/role-chooser" element={<HodRoleChooser />} />

              <Route path="/hod" element={<HodLayout />}>
                <Route index element={<Navigate to="/hod/dashboard" replace />} />
                <Route path="dashboard" element={<HodDashboard />} />
                <Route path="college-basket" element={<HodCollegeBasket />} />

                {/* Course Basket (Tier 2 Selection Route) */}
                <Route path="course-basket" element={<HodCourseBasket />} />
                <Route path="curriculum/course-basket" element={<Navigate to="/hod/course-basket" replace />} />

                {/* Isolated PG / MBA HOD Basket Setup */}
                <Route
                  path="pg/mba/baskets"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="PG MBA Basket Setup">
                      <MbaBasketSetup />
                    </SecondLanguageRestrictedGuard>
                  }
                />

                <Route
                  path="faculty/class-teacher"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Class Teacher Assignment">
                      <ClassTeacherAssignment />
                    </SecondLanguageRestrictedGuard>
                  }
                />

                {/* Modular HOD Students Section */}
                <Route
                  path="students"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Students Hub">
                      <HodStudents />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="inter-dept-students"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Inter-Departmental Students">
                      <HodInterDeptStudents />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="external-students"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="External Outgoing Students">
                      <ExternalOutgoingStudents role="HOD" />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="late-movement"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Late & Movement Tracking">
                      <LateMovementTracking role="HOD" />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route path="students/inter-dept" element={<Navigate to="/hod/inter-dept-students" replace />} />
                <Route
                  path="students/attendance"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Attendance">
                      <HodStudentAttendance />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/profile"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Profiles">
                      <HodStudentProfile />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/course-registration"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Course Registration">
                      <HodStudentCourseRegistration />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/notes"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Notes">
                      <HodStudentNotes />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/internals"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Internals">
                      <HodStudentInternals />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/results"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Exam Results">
                      <HodStudentResults />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/disciplinary"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Student Disciplinary">
                      <HodStudentDisciplinary />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/progress-report"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="Progress Report">
                      <HodStudentProgressReport />
                    </SecondLanguageRestrictedGuard>
                  }
                />
                <Route
                  path="students/external-inter-dept"
                  element={
                    <SecondLanguageRestrictedGuard moduleName="External / Inter-Department">
                      <HodStudentExternalInterDept />
                    </SecondLanguageRestrictedGuard>
                  }
                />

                {/* Modular Faculty Section with Sub-Routes */}
                <Route path="faculty" element={<HodFaculty />}>
                  <Route index element={<FacultyManagementHub />} />
                  <Route path="profiles" element={<TeachersProfiles />} />
                  <Route path="workload" element={<WorkloadManagement />} />
                  <Route path="subject-allocation" element={<HodSubjectAllocation />} />
                  <Route
                    path="class-teacher"
                    element={
                      <SecondLanguageRestrictedGuard moduleName="Class Teacher Assignment">
                        <ClassTeacherAssignment />
                      </SecondLanguageRestrictedGuard>
                    }
                  />
                  <Route path="leave" element={<LeaveManagement />} />
                  <Route path="leaves" element={<Navigate to="/hod/faculty/leave" replace />} />
                  <Route path="substitutions" element={<SubstitutionsView role="HOD" />} />
                  <Route path="log-book" element={<DigitalLogBookView key="hod-faculty-logbook" role="HOD" />} />
                </Route>

                <Route path="pending-approvals" element={<HodPendingApprovals />} />
                <Route path="announcements" element={<HodAnnouncements />} />
                <Route path="parent-messages" element={<FacultyParentMessages roleLabel="HOD" />} />
                <Route path="profile" element={<HodProfile />} />
                <Route path="timetable" element={<HodTimetable />} />
                <Route path="leave" element={<LeaveManagement />} />
                <Route path="substitutions" element={<SubstitutionsView role="HOD" />} />
                <Route path="log-book" element={<DigitalLogBookView key="hod-logbook" role="HOD" />} />
              </Route>
            </Route>

            {/* Class Teacher Shared TEACHER Scope */}
            <Route element={<ProtectedRoute allowedRoles={['TEACHER']} />}>
              <Route path="/teacher/role-chooser" element={<TeacherRoleChooser />} />

              <Route path="/teacher" element={<TeacherLayout />}>
                <Route index element={<Navigate to="/teacher/dashboard" replace />} />
                <Route path="dashboard" element={<TeacherDashboard />} />
                <Route path="my-subject-classes" element={<MySubjectClasses />} />
                <Route path="approvals" element={<TeacherApprovals />} />
                <Route path="timetable" element={<TeacherTimetable />} />
                <Route path="substitutions" element={<SubstitutionsView role="CLASS_TEACHER" />} />
                <Route path="log-book" element={<DigitalLogBookView role="CLASS_TEACHER" />} />
                <Route path="notices" element={<TeacherNotices />} />
                <Route path="parent-messages" element={<FacultyParentMessages roleLabel="Class Teacher" />} />
                <Route path="profile" element={<TeacherProfile />} />
                <Route path="settings" element={<TeacherSettings />} />
                <Route path="fine" element={<TeacherFine />} />

                {/* Class Teacher Student Sub-Modules */}
                <Route path="students" element={<TeacherStudents />} />
                <Route path="progress-report" element={<TeacherProgressReport />} />
                <Route path="attendance" element={<TeacherAttendance />} />
                <Route path="marks" element={<TeacherMarks />} />
                <Route path="course-registration" element={<CourseRegistration />} />
                <Route path="external-students" element={<ExternalOutgoingStudents role="CLASS_TEACHER" />} />
                <Route path="late-movement" element={<LateMovementTracking role="CLASS_TEACHER" />} />
                <Route path="notes" element={<TeacherNotes />} />
              </Route>
            </Route>

            {/* Subject Teacher Dedicated Layout & Pages (Accessible by TEACHER & HOD) */}
            <Route element={<ProtectedRoute allowedRoles={['TEACHER', 'HOD']} />}>
              <Route path="/subject-teacher" element={<SubjectTeacherLayout />}>
                <Route index element={<Navigate to="/subject-teacher/dashboard" replace />} />
                <Route path="dashboard" element={<SubjectTeacherDashboard />} />
                <Route path="classes" element={<SubjectTeacherClasses />} />
                <Route path="attendance" element={<SubjectTeacherAttendance />} />
                <Route path="late-movement" element={<LateMovementTracking role="SUBJECT_TEACHER" />} />
                <Route path="log-book" element={<DigitalLogBookView key="st-logbook" role="SUBJECT_TEACHER" />} />
                <Route path="timetable" element={<SubjectTeacherTimetable />} />
                <Route path="leave-request" element={<SubjectTeacherLeaveRequest />} />
                <Route path="substitutions" element={<SubstitutionsView role="SUBJECT_TEACHER" />} />
                <Route path="notices" element={<SubjectTeacherNotices />} />
                <Route path="parent-messages" element={<FacultyParentMessages roleLabel="Subject Teacher" />} />
                <Route path="profile" element={<SubjectTeacherProfile />} />
                <Route path="settings" element={<SubjectTeacherProfile />} />

                {/* Subject Teacher Modular Students Sub-Routes */}
                <Route path="students" element={<SubjectTeacherClassList />} />
                <Route path="students/class-list" element={<SubjectTeacherClassList />} />
                <Route path="students/internal-marks" element={<SubjectTeacherInternalMarks />} />
                <Route path="students/assignments" element={<SubjectTeacherAssignments />} />
                <Route path="students/term-results" element={<SubjectTeacherTermResults />} />
                <Route path="students/course-notes" element={<SubjectTeacherCourseNotes />} />
                <Route path="students/university-practical" element={<SubjectTeacherUniversityPractical />} />

                <Route path="*" element={<Navigate to="/subject-teacher/dashboard" replace />} />
              </Route>
            </Route>

            {/* Principal Scope */}
            <Route element={<ProtectedRoute allowedRoles={['PRINCIPAL']} />}>
              <Route path="/principal" element={<PrincipalLayout />}>
                <Route index element={<Navigate to="/principal/dashboard" replace />} />
                <Route path="dashboard" element={<PrincipalDashboard />} />
                <Route path="departments" element={<PrincipalHODs />} />
                <Route path="hods" element={<PrincipalHODs />} />
                <Route path="approvals" element={<PrincipalPendingApprovals />} />
                <Route path="notices" element={<PrincipalNotices />} />
                <Route path="messages" element={<PrincipalMessages />} />
                <Route path="faculty" element={<PrincipalFacultyManagement />} />
                <Route path="students" element={<PrincipalStudentsManagement />} />
                <Route path="progress-report" element={<PrincipalProgressReport />} />
                <Route path="timetable" element={<PrincipalTimetable />} />
                <Route
                  path="log-book"
                  element={<DigitalLogBookView role="PRINCIPAL" readOnly />}
                />
                <Route
                  path="leaves"
                  element={<LeaveManagement isPrincipalLeaveConsole />}
                />
                <Route path="substitutions" element={<SubstitutionsView role="PRINCIPAL" />} />
                <Route path="late-movement" element={<LateMovementTracking role="PRINCIPAL" />} />
                <Route path="profile" element={<PrincipalProfile />} />
                <Route path="*" element={<Navigate to="/principal/dashboard" replace />} />
              </Route>
            </Route>

            {/* Student Scope */}
            <Route element={<ProtectedRoute allowedRoles={['STUDENT']} />}>
              <Route path="/student" element={<StudentLayout />}>
                <Route index element={<Navigate to="/student/dashboard" replace />} />
                <Route path="dashboard" element={<StudentDashboard />} />
                <Route path="attendance" element={<StudentAttendance />} />
                <Route path="late-movement" element={<LateMovementTracking role="STUDENT" />} />
                <Route path="log-book" element={<DigitalLogBookView role="STUDENT" />} />
                <Route path="marks" element={<StudentMarks />} />
                <Route path="timetable" element={<StudentTimetable />} />
                <Route path="course-registration" element={<StudentCourseRegistration />} />
                <Route path="pg/mba/course-selection" element={<MbaStudentSelection />} />
                <Route path="profile" element={<StudentProfile />} />
                <Route path="progress-report" element={<StudentProgressReport />} />
                <Route path="disciplinary" element={<StudentDisciplinary />} />
                <Route path="notes" element={<StudentNotes />} />
                <Route path="notices" element={<StudentNotices />} />
                <Route path="*" element={<Navigate to="/student/dashboard" replace />} />
              </Route>
            </Route>

            {/* Parent Scope */}
            <Route element={<ProtectedRoute allowedRoles={['PARENT']} />}>
              <Route path="/parent" element={<ParentsLayout />}>
                <Route index element={<Navigate to="/parent/dashboard" replace />} />
                <Route path="dashboard" element={<ParentDashboard />} />
                <Route path="student-profile" element={<ParentStudentProfile />} />
                <Route path="courses" element={<ParentCourseSubjects />} />
                <Route path="course-subjects" element={<Navigate to="/parent/courses" replace />} />
                <Route path="attendance" element={<ParentAttendance />} />
                <Route path="marks-results" element={<ParentMarksResults />} />
                <Route path="timetable" element={<ParentTimetable />} />
                <Route path="late-movement" element={<LateMovementTracking role="PARENT" />} />
                <Route path="announcements" element={<ParentAnnouncements />} />
                <Route path="communication" element={<ParentTeacherCommunication />} />
                <Route path="reports" element={<ParentReportsDownloads />} />
                <Route path="profile" element={<ParentProfile />} />
                <Route path="*" element={<Navigate to="/parent/dashboard" replace />} />
              </Route>
            </Route>

            {/* Fallback to Login */}
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}