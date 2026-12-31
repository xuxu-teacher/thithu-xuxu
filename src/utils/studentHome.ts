import { callRpc, isMissingFunction } from './net'
import { ExamFileUrls, fetchSubmittedExamFiles } from './examFilesApi'

/** Dữ liệu trang chủ học sinh: 1 lượt gọi student_home (schema_performance.sql), dự phòng bằng các hàm cũ. */

export interface HomeExam {
  exam_id: string
  title: string
  wave_number: number
  duration_minutes: number
  open_at: string
  close_at: string
  attempt_status: string
  eligible: boolean
  category?: string | null // có sau nang_cap_2026_12_31_chuyen_muc.sql; chưa có thì suy từ tên đề
}

export interface HomeProgress {
  exam_id: string
  title: string
  wave_number: number
  score: number
  max_points: number
  submitted_at: string
}

export interface PublicInfo {
  tuition_fee: string | null
  schedule_info: string | null
  study_duration: string | null
}

export interface StudentHome {
  exams: HomeExam[]
  progress: HomeProgress[]
  files: Record<string, ExamFileUrls>
  filesError: string | null
  tuitionPaid: boolean | null
  publicInfo: PublicInfo | null
}

interface HomeRpc {
  exams: HomeExam[]
  progress: HomeProgress[]
  files: { exam_id: string; source_url: string | null; solution_url: string | null; opened?: boolean }[]
  tuition_paid: boolean | null
  public_info: PublicInfo | null
}

export async function fetchStudentHome(
  studentId: string,
  classId: string,
): Promise<{ home: StudentHome | null; error: string | null }> {
  const r = await callRpc<HomeRpc | null>('student_home', { p_student_id: studentId }, { retries: 3 })
  if (r.data) {
    const d = r.data
    return {
      home: {
        exams: d.exams,
        progress: d.progress,
        files: Object.fromEntries(d.files.map((f) => [f.exam_id, { source: f.source_url, solution: f.solution_url, opened: f.opened }])),
        filesError: null,
        tuitionPaid: d.tuition_paid,
        publicInfo: d.public_info,
      },
      error: null,
    }
  }
  if (r.error?.transient) return { home: null, error: r.error.message }
  if (r.error && !isMissingFunction(r.error)) console.error('student_home', r.error)

  const id = { p_student_id: studentId }
  const [exams, files, progress, paid, info] = await Promise.all([
    callRpc<HomeExam[]>('list_exams_for_student', { p_class_id: classId, ...id }),
    fetchSubmittedExamFiles(studentId),
    callRpc<HomeProgress[]>('get_student_progress', id),
    callRpc<boolean | null>('get_my_tuition_status', id),
    callRpc<PublicInfo[]>('get_class_public_info', { p_class_id: classId }),
  ])
  if (exams.error) return { home: null, error: exams.error.message }
  return {
    home: {
      exams: exams.data || [],
      progress: progress.data || [],
      files: files.map,
      filesError: files.error,
      tuitionPaid: paid.data ?? null,
      publicInfo: info.data?.[0] ?? null,
    },
    error: null,
  }
}
