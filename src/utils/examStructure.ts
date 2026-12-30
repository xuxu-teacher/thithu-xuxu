import type { PartNo } from './questionSplitter'

/**
 * Cấu trúc đề khi gán ID6. "Phần" ở đây là LOẠI câu hỏi, không phải số La Mã in trong đề:
 *   1 – nhiều lựa chọn, 2 – đúng/sai, 3 – trả lời ngắn, 4 – tự luận.
 * Số câu mỗi phần tuỳ ý (không bắt buộc 12-4-6), đánh số lại từ 1 ở mỗi phần hoặc liên tục cả đề.
 */
export const ALL_PARTS: PartNo[] = [1, 2, 3, 4]

export const PART_SHORT: Record<PartNo, string> = {
  1: 'Nhiều lựa chọn',
  2: 'Đúng/Sai',
  3: 'Trả lời ngắn',
  4: 'Tự luận',
}

const PART_TITLES: Record<PartNo, string> = {
  1: 'CÂU TRẮC NGHIỆM NHIỀU LỰA CHỌN',
  2: 'CÂU TRẮC NGHIỆM ĐÚNG SAI',
  3: 'CÂU TRẮC NGHIỆM TRẢ LỜI NGẮN',
  4: 'CÂU TỰ LUẬN',
}

const ROMAN = ['I', 'II', 'III', 'IV']

/** Tiêu đề các phần CÓ trong đề, số La Mã đánh theo thứ tự xuất hiện (đề chỉ có TN + tự luận → I, II) */
export function partHeadings(present: Iterable<PartNo>): { part: PartNo; heading: string }[] {
  const set = new Set(present)
  return ALL_PARTS.filter((p) => set.has(p)).map((part, i) => ({ part, heading: `${ROMAN[i]}. ${PART_TITLES[part]}` }))
}

/** Khoảng số câu của một phần theo lời dẫn trong đề, vd "từ câu 22 đến câu 25" → [22, 25] */
export type NumRange = [number, number]
export type DeclaredRanges = Partial<Record<PartNo, NumRange>>

export interface QRef {
  part: PartNo
  num: number
}

const inRange = (n: number, r?: NumRange) => !!r && n >= r[0] && n <= r[1]

/** Các câu có vẻ bị AI bỏ sót, suy từ số câu AI trả về, lời dẫn của đề và chữ rút từ PDF. */
export function findMissing(ai: QRef[], local: QRef[], declared: DeclaredRanges): QRef[] {
  if (ai.length === 0) return []
  const numsOf = (list: QRef[], p: PartNo) => list.filter((q) => q.part === p).map((q) => q.num)
  const used = new Set(ai.map((q) => q.num))
  const aiParts = ALL_PARTS.filter((p) => numsOf(ai, p).length > 0)
  const otherParts = ALL_PARTS.filter((p) => !aiParts.includes(p))
  const overlaps = (p: PartNo) =>
    numsOf(local, p).some((n) => used.has(n)) || [...used].some((n) => inRange(n, declared[p]))
  // Đánh số liên tục cả đề ⇔ không số câu nào lặp lại giữa các phần
  const continuous = used.size === ai.length && (aiParts.length > 1 || !otherParts.some(overlaps))
  const missing: QRef[] = []

  if (continuous) {
    const max = Math.max(...used, ...local.map((q) => q.num), ...ALL_PARTS.map((p) => declared[p]?.[1] ?? 0))
    let prev: PartNo = aiParts[0]
    for (let n = 1; n <= max; n++) {
      const hit = ai.find((q) => q.num === n)
      if (hit) {
        prev = hit.part
        continue
      }
      const part = local.find((q) => q.num === n)?.part ?? ALL_PARTS.find((p) => inRange(n, declared[p])) ?? prev
      missing.push({ part, num: n })
    }
    return missing
  }

  for (const p of ALL_PARTS) {
    const have = numsOf(ai, p)
    const max = Math.max(0, ...have, ...numsOf(local, p), declared[p]?.[1] ?? 0)
    for (let n = 1; n <= max; n++) if (!have.includes(n)) missing.push({ part: p, num: n })
  }
  return missing
}
