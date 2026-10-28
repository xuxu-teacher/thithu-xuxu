import { QuestionPart } from '../types'

/** Tiêu đề 4 phần theo cấu trúc đề kiểm tra mới (GDPT 2018). */
export const PART_TITLES: Record<QuestionPart, string> = {
  mcq: 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn',
  true_false: 'PHẦN II. Câu trắc nghiệm đúng sai',
  short_answer: 'PHẦN III. Câu trắc nghiệm trả lời ngắn',
  essay: 'PHẦN IV. Tự luận',
}

export const PART_ORDER: QuestionPart[] = ['mcq', 'true_false', 'short_answer', 'essay']

/** Điểm mặc định mỗi câu khi đổi dạng câu (thang 3 – 2 – 2 – 3). */
export const DEFAULT_POINTS: Record<QuestionPart, number> = {
  mcq: 0.25,
  true_false: 1,
  short_answer: 0.5,
  essay: 1,
}

/** Cấu trúc khuyến nghị đề 4 phần khối 10, 11 (tổng 10 điểm). */
export const FOUR_PART_TARGET: Record<QuestionPart, { count: number; points: number }> = {
  mcq: { count: 12, points: 3 },
  true_false: { count: 2, points: 2 },
  short_answer: { count: 4, points: 2 },
  essay: { count: 3, points: 3 },
}

export function hasEssay(questions: { part: QuestionPart }[]): boolean {
  return questions.some((q) => q.part === 'essay')
}

/**
 * Nhóm câu hỏi theo phần (giữ thứ tự gốc trong mỗi phần) và đánh số lại từ 1 ở mỗi phần —
 * dùng cho đề 4 phần (học sinh ghi "Câu 1, Câu 2..." của Phần IV trên giấy làm bài).
 */
export function groupByPart<T extends { part: QuestionPart }>(
  questions: T[],
): { part: QuestionPart; items: { q: T; no: number }[] }[] {
  return PART_ORDER.map((part) => ({
    part,
    items: questions.filter((q) => q.part === part).map((q, i) => ({ q, no: i + 1 })),
  })).filter((g) => g.items.length > 0)
}

export function round2(x: number): number {
  return Math.round(x * 100) / 100
}

/** Tổng điểm từng phần + toàn đề. */
export function pointsByPart(questions: { part: QuestionPart; points: number }[]) {
  const by: Record<QuestionPart, { count: number; points: number }> = {
    mcq: { count: 0, points: 0 },
    true_false: { count: 0, points: 0 },
    short_answer: { count: 0, points: 0 },
    essay: { count: 0, points: 0 },
  }
  let total = 0
  for (const q of questions) {
    const p = Number(q.points) || 0
    by[q.part].count++
    by[q.part].points = round2(by[q.part].points + p)
    total += p
  }
  return { by, total: round2(total) }
}
