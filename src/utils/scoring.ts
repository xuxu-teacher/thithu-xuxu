import type { Question, ScoringMethod, StudentAnswer, TrueFalseOption } from '../types'

/**
 * ============================================================
 * BỘ CHẤM ĐIỂM DÙNG CHUNG — nguồn duy nhất cho:
 *   - thi trực tuyến (hiển thị lại kết quả từng câu, đề thi thử),
 *   - chấm phiếu giấy OMR (src/utils/omr.ts -> scorePaper),
 *   - và là bản "soi gương" 1-1 của các hàm SQL chấm tại máy chủ
 *     (supabase/schema_fix_scoring_pdf.sql: sa_normalize, sa_equal,
 *      mcq_norm, tf_bool, score_objective).
 * Sửa quy tắc ở đây thì PHẢI sửa đúng như vậy trong file SQL.
 * ============================================================
 */

/** Tỉ lệ điểm câu Đúng/Sai 4 ý theo quy chế Bộ GDĐT: 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1. */
export const MINISTRY_RATIO: readonly number[] = [0, 0.1, 0.25, 0.5, 1]

/** Làm tròn 2 chữ số thập phân — chống sai số dấu phẩy động (0.1 + 0.2 = 0.30000000000000004). */
export function roundScore(x: number): number {
  return Math.round((Number(x) || 0) * 100 + Number.EPSILON) / 100
}

// ---------------- PHẦN I: TRẮC NGHIỆM 4 PHƯƠNG ÁN ----------------

/** Chuẩn hoá chữ cái phương án: " b. " -> "B"; không phải A/B/C/D -> "" */
export function normalizeMcqKey(v: unknown): string {
  const s = String(v ?? '')
    .trim()
    .replace(/[\s.():]/g, '')
    .toUpperCase()
  return /^[A-D]$/.test(s) ? s : ''
}

export function mcqEqual(answer: unknown, key: unknown): boolean {
  const a = normalizeMcqKey(answer)
  return a !== '' && a === normalizeMcqKey(key)
}

// ---------------- PHẦN II: ĐÚNG / SAI ----------------

/** true/false/"true"/"false"/"Đ"/"S"/"Đúng"/"Sai"/1/0 -> boolean; không xác định -> null */
export function toBool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : null
  if (typeof v !== 'string') return null
  const s = v
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đð]/g, 'd')
  if (s === 'true' || s === 'd' || s === 'dung' || s === '1') return true
  if (s === 'false' || s === 's' || s === 'sai' || s === '0') return false
  return null
}

/** Điểm câu Đúng/Sai theo số ý đúng. */
export function tfScore(correctCount: number, totalSubs: number, points: number, method: ScoringMethod): number {
  const p = Number(points) || 0
  if (method === 'equal_split') return totalSubs > 0 ? (p * correctCount) / totalSubs : 0
  return p * (MINISTRY_RATIO[Math.min(Math.max(correctCount, 0), 4)] ?? 0)
}

function countCorrectSub(options: TrueFalseOption[], answer: Record<string, unknown> | undefined) {
  if (!answer) return { correct: 0, total: options.length }
  let correct = 0
  for (const opt of options) {
    const a = toBool(answer[opt.key])
    const k = toBool(opt.correct) ?? false
    if (a !== null && a === k) correct++
  }
  return { correct, total: options.length }
}

// ---------------- PHẦN III: TRẢ LỜI NGẮN ----------------

// Dấu trừ/gạch ngang Unicode hay gặp khi gõ trên điện thoại hoặc copy từ Word/MathType
const MINUS_RE = /[−‒–—‐‑﹣－]/g
const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)$/
const FRAC_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))\/([+-]?(?:\d+\.?\d*|\.\d+))$/

/** Bỏ "vỏ" LaTeX/HTML quanh đáp án: $-1{,}5$ -> -1,5 ; \dfrac{13}{4} -> 13/4 ; <p>2,5</p> -> 2,5 */
function stripMarkup(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\left|\\right|\\[,;:! ]/g, '')
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/[${}]/g, '')
}

/**
 * Chuẩn hoá đáp án trả lời ngắn — áp dụng cho CẢ đáp án giáo viên LẪN bài làm học sinh:
 *  1) bỏ vỏ LaTeX/HTML, bỏ mọi khoảng trắng (kể cả khoảng trắng không ngắt);
 *  2) dấu phẩy thập phân -> dấu chấm;
 *  3) dấu trừ Unicode (−, –, —, …) -> '-';
 *  4) nếu là số thực: đưa về dạng số chuẩn (2,50 = 2.5 ; ,5 = .5 = 0.5 ; -0 = 0 ; +3 = 3 ; 5. = 5);
 *  5) không phải số: viết thường để so khớp chữ.
 */
export function normalizeShortAnswer(value: string): string {
  let s = stripMarkup(String(value ?? ''))
    .replace(MINUS_RE, '-')
    .replace(/＋/g, '+')
    .replace(/[\s​﻿]+/g, '')
    .replace(/,/g, '.')
  // "2,5." (dấu chấm hết câu) -> "2.5"
  if (!NUM_RE.test(s) && /\.$/.test(s) && NUM_RE.test(s.slice(0, -1))) s = s.slice(0, -1)
  if (s !== '' && NUM_RE.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return String(n === 0 ? 0 : n)
  }
  return s.toLowerCase()
}

/** Giá trị số của đáp án (nhận cả phân số a/b); không phải số -> null */
export function shortAnswerValue(value: string): number | null {
  const s = normalizeShortAnswer(value)
  if (s === '') return null
  if (NUM_RE.test(s)) return Number(s)
  const m = s.match(FRAC_RE)
  if (m) {
    const den = Number(m[2])
    if (den !== 0) return Number(m[1]) / den
  }
  return null
}

/** Đáp án là một số thập phân hợp lệ (dùng để cảnh báo đáp án/bài làm lạ) */
export function isShortNumeric(value: string): boolean {
  return NUM_RE.test(normalizeShortAnswer(value))
}

/** So khớp trả lời ngắn: trống luôn sai; so theo giá trị số (kể cả phân số), nếu không thì so chuỗi đã chuẩn hoá. */
export function shortAnswerEqual(a: string, b: string): boolean {
  const na = normalizeShortAnswer(a || '')
  const nb = normalizeShortAnswer(b || '')
  if (!na || !nb) return false
  if (na === nb) return true
  const va = shortAnswerValue(na)
  const vb = shortAnswerValue(nb)
  return va !== null && vb !== null && Math.abs(va - vb) < 1e-9
}

/** Làm gọn đáp án để HIỂN THỊ/LƯU (giữ dấu phẩy kiểu Việt Nam): "$-1{,}5$." -> "-1,5" */
export function cleanShortAnswerText(value: string): string {
  return stripMarkup(String(value ?? ''))
    .replace(MINUS_RE, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;]\s*$/, '')
    .trim()
}

// ---------------- CHẤM 1 CÂU / CẢ ĐỀ ----------------

/** Chấm 1 câu, trả về điểm đạt được (0..question.points) */
export function scoreQuestion(q: Question, answer: StudentAnswer | undefined, method: ScoringMethod): number {
  const points = Number(q.points) || 0

  if (q.part === 'mcq') {
    return typeof answer === 'string' && mcqEqual(answer, q.correct_answer) ? points : 0
  }

  if (q.part === 'short_answer') {
    return typeof answer === 'string' && shortAnswerEqual(answer, q.correct_answer || '') ? points : 0
  }

  // Tự luận: điểm do AI/giáo viên chấm riêng (bảng essay_answers), không chấm ở đây.
  if (q.part === 'essay') return 0

  // true_false
  const options = (q.options as TrueFalseOption[]) || []
  const ans = answer && typeof answer === 'object' ? (answer as Record<string, unknown>) : undefined
  const { correct, total } = countCorrectSub(options, ans)
  return tfScore(correct, total, points, method)
}

export function scoreExam(
  questions: Question[],
  answers: Record<string, StudentAnswer>,
  method: ScoringMethod,
): { total: number; max: number; perQuestion: Record<string, number> } {
  let total = 0
  let max = 0
  const perQuestion: Record<string, number> = {}

  for (const q of questions) {
    const s = scoreQuestion(q, answers[q.id], method)
    perQuestion[q.id] = roundScore(s)
    total += s
    max += Number(q.points) || 0
  }

  return { total: roundScore(total), max: roundScore(max), perQuestion }
}
