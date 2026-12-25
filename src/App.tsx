import { Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import TopBar from './components/TopBar'
import ErrorBoundary from './components/ErrorBoundary'
import { TeacherRoute, StudentRoute } from './components/ProtectedRoute'

import Home from './pages/Home'
import StudentLogin from './pages/StudentLogin'
import StudentDisclosurePage from './pages/StudentDisclosurePage'
import StudentTuitionApplication from './pages/StudentTuitionApplication'
import StudentPracticeList from './pages/StudentPracticeList'
import StudentPracticeTake from './pages/StudentPracticeTake'
import StudentDashboard from './pages/StudentDashboard'
import StudentLessons from './pages/StudentLessons'
import StudentExamTake from './pages/StudentExamTake'
import StudentResult from './pages/StudentResult'
import { lazyPage } from './utils/lazyPage'

// Trang giáo viên chỉ tải khi mở tới: máy học sinh không phải tải bộ đọc Word/Excel/PDF, chấm phiếu...
const TeacherLogin = lazyPage(() => import('./pages/TeacherLogin'))
const TeacherDashboard = lazyPage(() => import('./pages/TeacherDashboard'))
const TeacherClassDetail = lazyPage(() => import('./pages/TeacherClassDetail'))
const TeacherExamCreate = lazyPage(() => import('./pages/TeacherExamCreate'))
const TeacherExamResults = lazyPage(() => import('./pages/TeacherExamResults'))
const TeacherExamEdit = lazyPage(() => import('./pages/TeacherExamEdit'))
const TeacherEssayGrading = lazyPage(() => import('./pages/TeacherEssayGrading'))
const TeacherAllExams = lazyPage(() => import('./pages/TeacherAllExams'))
const TeacherLessons = lazyPage(() => import('./pages/TeacherLessons'))
const TeacherQuestionBankUpload = lazyPage(() => import('./pages/TeacherQuestionBankUpload'))
const TeacherExamFromMatrix = lazyPage(() => import('./pages/TeacherExamFromMatrix'))
const TeacherExamCreateHub = lazyPage(() => import('./pages/TeacherExamCreateHub'))
const TeacherManagement = lazyPage(() => import('./pages/TeacherManagement'))
const TeacherWordStandardize = lazyPage(() => import('./pages/TeacherWordStandardize'))
const TeacherAssignId = lazyPage(() => import('./pages/TeacherAssignId'))
const TeacherPaperGrading = lazyPage(() => import('./pages/TeacherPaperGrading'))
const TeacherPaperGradingDetail = lazyPage(() => import('./pages/TeacherPaperGradingDetail'))
const TeacherExamSimilar = lazyPage(() => import('./pages/TeacherExamSimilar'))
const TeacherPracticeExamCreate = lazyPage(() => import('./pages/TeacherPracticeExamCreate'))

export default function App() {
  return (
    <>
      <TopBar />
      <ErrorBoundary>
        <Suspense fallback={<div className="container">Đang tải...</div>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/teacher/login" element={<TeacherLogin />} />
            <Route path="/student/login" element={<StudentLogin />} />

            <Route
              path="/teacher/paper-grading"
              element={
                <TeacherRoute>
                  <TeacherPaperGrading />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/paper-grading/:batchId"
              element={
                <TeacherRoute>
                  <TeacherPaperGradingDetail />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/dashboard"
              element={
                <TeacherRoute>
                  <TeacherDashboard />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/classes/:classId"
              element={
                <TeacherRoute>
                  <TeacherClassDetail />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/classes/:classId/exams/new"
              element={
                <TeacherRoute>
                  <TeacherExamCreate />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/exams"
              element={
                <TeacherRoute>
                  <TeacherAllExams />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/exams/:examId/edit"
              element={
                <TeacherRoute>
                  <TeacherExamEdit />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/exams/:examId/results"
              element={
                <TeacherRoute>
                  <TeacherExamResults />
                </TeacherRoute>
              }
            />

            <Route
              path="/teacher/exams/:examId/essays"
              element={
                <TeacherRoute>
                  <TeacherEssayGrading />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/classes/:classId/exams/new-hub"
              element={
                <TeacherRoute>
                  <TeacherExamCreateHub />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/management"
              element={
                <TeacherRoute>
                  <TeacherManagement />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/question-bank"
              element={
                <TeacherRoute>
                  <TeacherQuestionBankUpload />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/classes/:classId/exams/new-from-matrix"
              element={
                <TeacherRoute>
                  <TeacherExamFromMatrix />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/exams/:examId/similar"
              element={
                <TeacherRoute>
                  <TeacherExamSimilar />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/classes/:classId/practice/new"
              element={
                <TeacherRoute>
                  <TeacherPracticeExamCreate />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/word-standardize"
              element={
                <TeacherRoute>
                  <TeacherWordStandardize />
                </TeacherRoute>
              }
            />
            <Route
              path="/teacher/gan-id"
              element={
                <TeacherRoute>
                  <TeacherAssignId />
                </TeacherRoute>
              }
            />
            <Route
              path="/student/disclosure"
              element={
                <StudentRoute>
                  <StudentDisclosurePage />
                </StudentRoute>
              }
            />
            <Route
              path="/student/tuition-application"
              element={
                <StudentRoute>
                  <StudentTuitionApplication />
                </StudentRoute>
              }
            />
            <Route
              path="/student/practice"
              element={
                <StudentRoute>
                  <StudentPracticeList />
                </StudentRoute>
              }
            />
            <Route
              path="/student/practice/:practiceExamId"
              element={
                <StudentRoute>
                  <StudentPracticeTake />
                </StudentRoute>
              }
            />
            <Route
              path="/teacher/lessons"
              element={
                <TeacherRoute>
                  <TeacherLessons />
                </TeacherRoute>
              }
            />
            <Route
              path="/student/lessons"
              element={
                <StudentRoute>
                  <StudentLessons />
                </StudentRoute>
              }
            />
            <Route
              path="/student/dashboard"
              element={
                <StudentRoute>
                  <StudentDashboard />
                </StudentRoute>
              }
            />
            <Route
              path="/student/exams/:examId/take"
              element={
                <StudentRoute>
                  <StudentExamTake />
                </StudentRoute>
              }
            />
            <Route
              path="/student/exams/:examId/result"
              element={
                <StudentRoute>
                  <StudentResult />
                </StudentRoute>
              }
            />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </>
  )
}
