// essay: tự luận (Phần IV đề 4 phần khối 10, 11) — học sinh tải ảnh bài làm, AI chấm.
export type QuestionPart = 'mcq' | 'true_false' | 'short_answer' | 'essay'
export type ScoringMethod = 'equal_split' | 'ministry_partial'
export type AttemptStatus = 'in_progress' | 'submitted' | 'missed' | 'disqualified'

// 4 mức độ nhận thức theo chương trình GDPT 2018 (Bộ GDĐT) — dùng cho kho
// câu hỏi và ma trận đề (chưa dùng ở luồng tạo đề thủ công hiện tại).
export type QuestionDifficulty = 'Nhận biết' | 'Thông hiểu' | 'Vận dụng' | 'Vận dụng cao'

export interface MCQOption {
  key: string // 'A' | 'B' | 'C' | 'D'
  html: string
}

export interface TrueFalseOption {
  key: string // 'a' | 'b' | 'c' | 'd'
  html: string
  correct: boolean
}

/** Ảnh trích xuất trực tiếp từ file Word (đã nhúng base64) */
export interface ParsedImage {
  id: string
  filename: string
  base64: string
  contentType: string
  rId?: string
}

export interface Question {
  id: string
  exam_id: string
  order_index: number
  part: QuestionPart
  content_html: string
  image_url?: string | null
  options: MCQOption[] | TrueFalseOption[] | null
  correct_answer?: string | null // mcq / short_answer
  explanation_html?: string | null
  points: number
}

export interface Exam {
  id: string
  teacher_id: string
  class_id: string
  title: string
  wave_number: number
  duration_minutes: number
  open_at: string
  close_at: string
  scoring_method: ScoringMethod
  requires_previous_wave: boolean
  essay_grace_minutes?: number // phút cộng thêm để tải ảnh Phần IV sau khi hết giờ
  source_pdf_url?: string | null // link PDF đề (HS chỉ nhận qua RPC get_exam_pdf_url sau khi nộp)
  source_pdf_path?: string | null // đường dẫn trong bucket exam-files
  source_pdf_generated?: boolean // true = web tự tạo từ câu hỏi; false = file PDF gốc GV tải lên
  solution_pdf_url?: string | null // link file LỜI GIẢI CHI TIẾT (PDF/Word) — HS chỉ nhận sau khi nộp
  solution_pdf_path?: string | null
  solution_pdf_generated?: boolean
  // Xem đáp án & chống gian lận (supabase/nang_cap_2026_12_29.sql)
  answer_reveal_mode?: 'IMMEDIATE_AFTER_SUBMIT' | 'AFTER_EXAM_DEADLINE'
  shuffle_questions?: boolean
  shuffle_options?: boolean
  require_fullscreen?: boolean
  max_violations?: number
  // Chuyên mục (supabase/nang_cap_2026_12_31_chuyen_muc.sql); null = đề cũ, web suy từ tên đề
  category?: string | null
  chapter_label?: string | null
}

/** Kết quả RPC get_exam_files: URL luôn null khi học sinh chưa nộp bài. */
export interface ExamFilesForStudent {
  has_submitted: boolean
  source_url: string | null
  solution_url: string | null
}

export interface ClassRoom {
  id: string
  teacher_id: string
  class_code: string
  class_name: string
  grade?: string | null
  tuition_fee?: string | null
  schedule_info?: string | null
  study_duration?: string | null
}

export interface TuitionApplication {
  id: string
  student_id: string
  class_id: string
  teacher_id: string
  student_full_name: string
  parent_name: string
  parent_phone: string
  note?: string | null
  reviewed: boolean
  created_at: string
  student_school_name?: string | null
  student_school_class?: string | null
  subject_registered?: string | null
  grade_registered?: string | null
  not_direct_student?: boolean
  parent_consent_text?: string | null
}

export interface TeacherDisclosure {
  teacher_id: string
  business_name?: string | null
  address?: string | null
  phone?: string | null
  school_year?: string | null
  subjects_info?: string | null
  teaching_form?: string | null
  tuition_rates?: string | null
  teacher_honorific?: string | null
  teacher_display_name?: string | null
  teacher_degree?: string | null
  teacher_major?: string | null
  teacher_workplace?: string | null
  principal_school_name?: string | null
  report_teaching_time?: string | null
}

export interface TeacherScheduleRow {
  id: string
  teacher_id: string
  class_label: string
  mon?: string | null
  tue?: string | null
  wed?: string | null
  thu?: string | null
  fri?: string | null
  sat?: string | null
  sun?: string | null
  order_index: number
}

export interface Chapter {
  id: string
  teacher_id: string
  grade: string
  title: string
  order_index: number
}

export interface Lesson {
  id: string
  chapter_id: string
  title: string
  link: string
  exam_file_link?: string | null
  solution_file_link?: string | null
  order_index: number
}

export interface Student {
  id: string
  class_id: string
  student_code: string
  full_name: string
  phone?: string | null
  tuition_paid?: boolean
  email?: string | null
}

export interface Attempt {
  id: string
  exam_id: string
  student_id: string
  status: AttemptStatus
  started_at: string | null
  submitted_at: string | null
  answers: Record<string, StudentAnswer>
  score: number | null
}

// Đáp án học sinh chọn cho 1 câu:
// mcq: "A"
// true_false: { a: true, b: false, c: true, d: true }
// short_answer: "chuỗi trả lời"
export type StudentAnswer = string | Record<string, boolean>

export interface TeacherSession {
  id: string
  full_name: string
  email: string
}

// ---------- QUẢN LÝ GIẤY TỜ SỔ SÁCH DẠY THÊM ----------

export interface TeacherDocument {
  id: string
  teacher_id: string
  category: string
  file_name: string
  storage_path: string
  note?: string | null
  created_at: string
}

// ---------- KHO CÂU HỎI (question_bank) + SINH ĐỀ THEO MA TRẬN ----------

export interface QuestionBankItem {
  id: string
  teacher_id: string
  grade: string
  chapter_id: string | null
  topic: string
  difficulty: QuestionDifficulty
  part: QuestionPart
  content_html: string
  image_url?: string | null
  options: MCQOption[] | TrueFalseOption[] | null
  correct_answer?: string | null
  explanation_html?: string | null
  points: number
  source_file?: string | null
  needs_review: boolean
}

/** Một ô trong ma trận đề: chủ đề × mức độ × dạng câu -> số lượng cần rút từ kho. */
export interface MatrixCell {
  topic: string
  difficulty: QuestionDifficulty
  part: QuestionPart
  count: number
}

/** Kết quả RPC create_exam_from_matrix — dùng để cảnh báo nếu kho không đủ câu ở ô nào. */
export interface MatrixGenerateResult {
  topic: string
  difficulty: QuestionDifficulty
  part: QuestionPart
  requested: number
  inserted: number
}

// ---------- ĐỀ THI THỬ (practice_exams) — tự luyện, không giới hạn số lần ----------

export interface PracticeExam {
  id: string
  title: string
  duration_minutes: number
  question_count: number
  created_at: string
  category?: string | null
}

export interface PracticeQuestion {
  id: string
  practice_exam_id: string
  order_index: number
  part: QuestionPart
  content_html: string
  image_url?: string | null
  options: MCQOption[] | TrueFalseOption[] | null
  correct_answer?: string | null
  explanation_html?: string | null
  points: number
}

// ---------- PHẦN IV TỰ LUẬN: bài làm ảnh + AI chấm ----------

export type EssayStatus = 'pending' | 'grading' | 'graded' | 'error'

export interface EssayStep {
  description: string
  max: number
  awarded: number
  comment?: string
}

export interface EssayError {
  where: string
  error: string
  fix: string
}

export interface EssayFeedback {
  readable?: boolean
  transcript?: string
  steps?: EssayStep[]
  errors?: EssayError[]
  comment?: string
  confidence?: string
}

export interface EssayImage {
  path: string
  url: string // link xem có hạn (signed URL)
}

export interface EssayAnswerView {
  id: string
  question_id: string
  student_id: string
  images: EssayImage[]
  status: EssayStatus
  ai_score: number | null
  ai_feedback: EssayFeedback | null
  needs_review: boolean
  error_message: string | null
  teacher_score: number | null
  teacher_comment: string | null
  graded_at: string | null
}

export interface StudentSession {
  id: string
  class_id: string
  full_name: string
  student_code: string
  class_code: string
}
