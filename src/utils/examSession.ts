import { ExamFilesForStudent, Question, ScoringMethod, StudentAnswer, TrueFalseOption } from '../types'
import { CallError, RetryInfo, callRpc, getJson, isMissingFunction } from './net'
import { fetchExamFiles } from './examFilesApi'

/**
 * Các lượt tải dữ liệu của học sinh: vào thi, nội dung đề, kết quả.
 * Hàm mới nằm trong supabase/schema_performance.sql; nếu cơ sở dữ liệu chưa chạy file đó thì
 * tự dùng các hàm cũ (chậm hơn nhưng vẫn chạy đúng).
 */

type OnRetry = (i: RetryInfo) => void

// ---------- VÀO THI ----------
export interface AttemptInfo {
  answers: Record<string, StudentAnswer> | null
  started_at: string
  objective_locked_at: string | null
  main_deadline: string | null
  final_deadline: string | null
  server_now: string
  has_essay: boolean
  content_version?: number
}

export type EnterResult =
  | { kind: 'ok'; info: AttemptInfo }
  | { kind: 'submitted' } // đã nộp bài này rồi -> sang trang kết quả
  | { kind: 'error'; message: string; canRetry: boolean }

export async function enterExam(examId: string, studentId: string, onRetry?: OnRetry): Promise<EnterResult> {
  const args = { p_exam_id: examId, p_student_id: studentId }
  const fail = (e: CallError): EnterResult => ({ kind: 'error', message: e.message, canRetry: e.transient })
  const check = (info: AttemptInfo | null | undefined): EnterResult =>
    info?.main_deadline
      ? { kind: 'ok', info }
      : { kind: 'error', message: 'Không tải được thông tin bài thi. Hãy thử lại.', canRetry: true }

  const r = await callRpc<AttemptInfo & { error?: string; submitted?: boolean }>('enter_exam', args, { onRetry })
  if (!r.error) {
    if (r.data?.submitted) return { kind: 'submitted' }
    if (r.data?.error) return { kind: 'error', message: r.data.error, canRetry: false }
    return check(r.data)
  }
  if (!isMissingFunction(r.error)) return fail(r.error)

  const start = await callRpc<string | null>('start_attempt', args, { onRetry })
  if (start.error) return fail(start.error)
  if (start.data) {
    return /đã nộp bài/i.test(start.data)
      ? { kind: 'submitted' }
      : { kind: 'error', message: start.data, canRetry: false }
  }
  const att = await callRpc<AttemptInfo[]>('get_my_attempt', args, { onRetry })
  if (att.error) return fail(att.error)
  return check(att.data?.[0])
}

// ---------- NỘI DUNG ĐỀ ----------
const contentCache = new Map<string, Question[]>()

/**
 * Lấy nội dung đề từ bộ nhớ đệm Vercel (/api/exam-content). Địa chỉ có kèm phiên bản đề nên
 * trình duyệt giữ lại được: F5 hoặc mở trang kết quả không phải tải lại. API lỗi -> đọc thẳng Supabase.
 */
export async function fetchExamContent(
  examId: string,
  studentId: string,
  version: number | undefined,
  onRetry?: OnRetry,
): Promise<{ questions: Question[]; error: CallError | null }> {
  const key = `${examId}:${version}`
  const hit = version === undefined ? undefined : contentCache.get(key)
  if (hit) return { questions: hit, error: null }

  if (version !== undefined) {
    const r = await getJson<{ questions: Question[] }>(`/api/exam-content?id=${examId}&v=${version}`, { retries: 2, onRetry })
    if (!r.error && r.data.questions?.length) {
      contentCache.set(key, r.data.questions)
      return { questions: r.data.questions, error: null }
    }
  }
  const db = await callRpc<Question[]>('get_exam_questions', { p_exam_id: examId, p_student_id: studentId }, { onRetry })
  return { questions: db.data || [], error: db.error }
}

// ---------- KẾT QUẢ ----------
export interface AttemptView {
  status: string
  answers: Record<string, StudentAnswer> | null
  score: number | null
  objective_score: number | null
  essay_score: number | null
}

export interface ExamResult {
  title: string
  scoringMethod: ScoringMethod
  version?: number
  attempt: AttemptView | null
  submitted: boolean
  files: { source: string | null; solution: string | null }
  filesError: string | null
  solutionsOpen: boolean // false: chưa tới giờ đóng cổng -> chưa cho xem đáp án/lời giải
  solutionsOpenAt: string | null
}

export async function fetchAttempt(examId: string, studentId: string): Promise<AttemptView | null> {
  const r = await callRpc<AttemptView[]>('get_my_attempt', { p_exam_id: examId, p_student_id: studentId }, { retries: 2 })
  return r.data?.[0] ?? null
}

export async function fetchExamResult(
  examId: string,
  studentId: string,
  onRetry?: OnRetry,
): Promise<{ result: ExamResult | null; error: CallError | null }> {
  const args = { p_exam_id: examId, p_student_id: studentId }
  const r = await callRpc<{
    title: string
    scoring_method: ScoringMethod
    content_version: number
    attempt: AttemptView | null
    files: ExamFilesForStudent | null
    solutions_open?: boolean
    solutions_open_at?: string | null
  } | null>('get_exam_result', args, { onRetry })

  if (!r.error) {
    if (!r.data) return { result: null, error: { message: 'Không tìm thấy đề thi.', status: 404, transient: false } }
    const { title, scoring_method, content_version, attempt, files, solutions_open, solutions_open_at } = r.data
    return {
      result: {
        title,
        scoringMethod: scoring_method,
        version: content_version,
        attempt,
        submitted: attempt?.status === 'submitted' || !!files?.has_submitted,
        files: { source: files?.source_url ?? null, solution: files?.solution_url ?? null },
        filesError: null,
        solutionsOpen: solutions_open ?? true,
        solutionsOpenAt: solutions_open_at ?? null,
      },
      error: null,
    }
  }
  if (!isMissingFunction(r.error)) return { result: null, error: r.error }

  const [info, att, f] = await Promise.all([
    callRpc<{ title: string; scoring_method: ScoringMethod; close_at: string }[]>('get_exam_info', { p_exam_id: examId }, { onRetry }),
    callRpc<AttemptView[]>('get_my_attempt', args, { onRetry }),
    fetchExamFiles(examId, studentId),
  ])
  const error = info.error || att.error
  if (error) return { result: null, error }
  const attempt = att.data?.[0] ?? null
  const closeAt = info.data?.[0]?.close_at ?? null
  return {
    result: {
      title: info.data?.[0]?.title || 'de-thi',
      scoringMethod: info.data?.[0]?.scoring_method || 'ministry_partial',
      attempt,
      submitted: attempt?.status === 'submitted' || f.submitted,
      files: f.files,
      filesError: f.error,
      solutionsOpen: !closeAt || Date.now() >= new Date(closeAt).getTime(),
      solutionsOpenAt: closeAt,
    },
    error: null,
  }
}

/** Đề bài (đã có sẵn trong bộ nhớ đệm) ghép với đáp án + lời giải. Chỉ gọi khi học sinh đã nộp bài. */
export async function fetchReviewQuestions(
  examId: string,
  studentId: string,
  version: number | undefined,
): Promise<{ questions: Question[]; error: CallError | null }> {
  const args = { p_exam_id: examId, p_student_id: studentId }
  if (version !== undefined) {
    const [content, sol] = await Promise.all([
      fetchExamContent(examId, studentId, version),
      callRpc<
        { id: string; correct_answer: string | null; explanation_html: string | null; tf_correct: Record<string, boolean> | null }[]
      >('get_exam_solutions', args),
    ])
    const byId = new Map((sol.data || []).map((s) => [s.id, s]))
    // Đủ đáp án cho mọi câu mới ghép; lệch (GV vừa sửa đề) thì đọc lại trọn bộ từ cơ sở dữ liệu.
    if (!content.error && content.questions.length > 0 && content.questions.every((q) => byId.has(q.id))) {
      return {
        questions: content.questions.map((q) => {
          const s = byId.get(q.id)!
          return {
            ...q,
            correct_answer: s.correct_answer,
            explanation_html: s.explanation_html,
            options:
              q.part === 'true_false' && s.tf_correct
                ? ((q.options as TrueFalseOption[]) || []).map((o) => ({ ...o, correct: s.tf_correct![o.key] }))
                : q.options,
          }
        }),
        error: null,
      }
    }
  }
  const db = await callRpc<Question[]>('get_exam_questions', args)
  return { questions: db.data || [], error: db.error }
}
