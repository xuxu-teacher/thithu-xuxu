import { StudentAnswer } from '../types'

/**
 * BẢN NHÁP BÀI LÀM TRÊN MÁY HỌC SINH (localStorage)
 * Ghi ngay mỗi lần chọn đáp án; chỉ xóa khi máy chủ xác nhận ĐÃ nộp bài.
 */

export type Answers = Record<string, StudentAnswer>

export interface ExamDraft {
  startedAt: string // nhận biết đúng lượt làm bài (GV cho làm lại -> giờ bắt đầu khác -> bỏ nháp cũ)
  answers: Answers
  dirty: boolean // còn thay đổi chưa gửi được lên máy chủ
  tabSwitches: number
  submitKey?: string // khóa chống trùng khi nộp bài, giữ nguyên qua các lần thử lại và F5
  flagged?: string[] // câu đánh dấu xem lại
  savedAt: number
}

const PREFIX = 'exam_draft:'
const MAX_AGE_MS = 14 * 24 * 3600_000

const keyOf = (examId: string, studentId: string) => `${PREFIX}${examId}:${studentId}`

/** Trả về false nếu trình duyệt không cho lưu (chế độ riêng tư, hết dung lượng). */
export function writeDraft(examId: string, studentId: string, draft: Omit<ExamDraft, 'savedAt'>): boolean {
  try {
    localStorage.setItem(keyOf(examId, studentId), JSON.stringify({ ...draft, savedAt: Date.now() }))
    return true
  } catch {
    return false
  }
}

function parse(raw: string | null): ExamDraft | null {
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as ExamDraft
    return d && typeof d.answers === 'object' && d.answers !== null ? d : null
  } catch {
    return null
  }
}

export function readDraft(examId: string, studentId: string, startedAt: string): ExamDraft | null {
  try {
    const d = parse(localStorage.getItem(keyOf(examId, studentId)))
    return d && new Date(d.startedAt).getTime() === new Date(startedAt).getTime() ? d : null
  } catch {
    return null
  }
}

export function clearDraft(examId: string, studentId: string) {
  try {
    localStorage.removeItem(keyOf(examId, studentId))
  } catch {
    /* trình duyệt chặn localStorage — không có gì để xóa */
  }
}

/** Dọn nháp cũ quá 14 ngày. */
export function pruneDrafts() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(PREFIX)) continue
      const d = parse(localStorage.getItem(k))
      if (!d || Date.now() - d.savedAt > MAX_AGE_MS) localStorage.removeItem(k)
    }
  } catch {
    /* bỏ qua */
  }
}
