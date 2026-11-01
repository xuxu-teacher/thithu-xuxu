import { Route, Routes } from 'react-router-dom'
import TopBar from './components/TopBar'
import { TeacherRoute, StudentRoute } from './components/ProtectedRoute'

import Home from './pages/Home'
import TeacherLogin from './pages/TeacherLogin'
import StudentLogin from './pages/StudentLogin'
import TeacherDashboard from './pages/TeacherDashboard'
import TeacherClassDetail from './pages/TeacherClassDetail'
import TeacherExamCreate from './pages/TeacherExamCreate'
import TeacherExamResults from './pages/TeacherExamResults'
import TeacherExamEdit from './pages/TeacherExamEdit'
import TeacherEssayGrading from './pages/TeacherEssayGrading'
import TeacherAllExams from './pages/TeacherAllExams'
import TeacherLessons from './pages/TeacherLessons'
import TeacherQuestionBankUpload from './pages/TeacherQuestionBankUpload'
import TeacherExamFromMatrix from './pages/TeacherExamFromMatrix'
import TeacherExamCreateHub from './pages/TeacherExamCreateHub'
import TeacherManagement from './pages/TeacherManagement'
import TeacherWordStandardize from './pages/TeacherWordStandardize'
import TeacherAssignId from './pages/TeacherAssignId'
import TeacherPaperGrading from './pages/TeacherPaperGrading'
import TeacherPaperGradingDetail from './pages/TeacherPaperGradingDetail'
import StudentDisclosurePage from './pages/StudentDisclosurePage'
import StudentTuitionApplication from './pages/StudentTuitionApplication'
import TeacherExamSimilar from './pages/TeacherExamSimilar'
import TeacherPracticeExamCreate from './pages/TeacherPracticeExamCreate'
import StudentPracticeList from './pages/StudentPracticeList'
import StudentPracticeTake from './pages/StudentPracticeTake'
import StudentDashboard from './pages/StudentDashboard'
import StudentLessons from './pages/StudentLessons'
import StudentExamTake from './pages/StudentExamTake'
import StudentResult from './pages/StudentResult'

export default function App() {
  return (
    <>
      <TopBar />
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
    </>
  )
}
