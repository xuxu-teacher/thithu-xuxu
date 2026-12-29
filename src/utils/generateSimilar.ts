import { supabase } from '../lib/supabaseClient'
import { Question } from '../types'

export interface SimilarVariant {
  content_html: string
  options: Question['options']
  correct_answer: string | null
  explanation_html: string
  changed_numbers: boolean
}

type Source = Pick<Question, 'part' | 'content_html' | 'options' | 'correct_answer' | 'explanation_html'>

async function post<T>(body: unknown, token?: string): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api/similar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Không kết nối được máy chủ. Kiểm tra Wi-Fi/4G rồi thử lại.')
  }
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) throw new Error(data?.error || 'Chưa tạo được câu tương tự. Thử lại sau ít phút.')
  return data as T
}

/** Học sinh luyện thêm: máy chủ tự đọc câu gốc và kiểm tra em đã nộp bài, đề đã mở đáp án. */
export function fetchSimilarForStudent(examId: string, studentId: string, questionId: string, seen: string[]) {
  return post<{ id: string | null; variant: SimilarVariant }>({
    action: 'student',
    exam_id: examId,
    student_id: studentId,
    question_id: questionId,
    seen,
  })
}

const CONCURRENCY = 3

/**
 * Giáo viên sinh đề tương tự: mỗi câu một lượt gọi, trả về đúng thứ tự đầu vào.
 * Câu nào AI không soạn được thì giữ nguyên câu gốc với changed_numbers = false.
 */
export async function generateSimilarQuestions(
  questions: Source[],
  onProgress?: (done: number, total: number) => void,
): Promise<SimilarVariant[]> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Phiên đăng nhập đã hết. Đăng nhập lại rồi thử tiếp.')

  const out: SimilarVariant[] = new Array(questions.length)
  let next = 0
  let done = 0
  let failed = 0
  let lastError = ''
  async function worker() {
    while (next < questions.length) {
      const i = next++
      const q = questions[i]
      try {
        out[i] = (await post<{ variant: SimilarVariant }>({ action: 'teacher', question: q }, token)).variant
      } catch (e) {
        failed++
        lastError = (e as Error).message
        out[i] = {
          content_html: q.content_html,
          options: q.options,
          correct_answer: q.correct_answer ?? null,
          explanation_html: q.explanation_html || '',
          changed_numbers: false,
        }
      }
      onProgress?.(++done, questions.length)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  if (failed === questions.length) throw new Error(`Không sinh được đề tương tự: ${lastError}`)
  return out
}
