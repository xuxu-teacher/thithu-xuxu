/**
 * Tách văn bản (rút từ PDF đề + lời giải) thành từng câu hỏi. "part" là LOẠI câu hỏi:
 *   1 – trắc nghiệm nhiều phương án, 2 – đúng/sai, 3 – trả lời ngắn, 4 – tự luận
 * Loại lấy theo chữ trong tiêu đề phần (vd "PHẦN II. TỰ LUẬN" → 4); tiêu đề không ghi loại thì theo số phần.
 * Số câu mỗi phần tuỳ ý, đánh số lại từ 1 hoặc liên tục cả đề đều được.
 * Ưu tiên lấy nội dung trong mục "LỜI GIẢI CHI TIẾT" (có cả đề + lời giải) nếu có.
 */

export type PartNo = 1 | 2 | 3 | 4

export interface SplitQuestion {
  part: PartNo
  num: number
  /** Nội dung câu (kèm lời giải nếu có), đã cắt gọn */
  text: string
  /** Nhãn mức độ có sẵn trong đề, ví dụ [MĐ2] → 2 */
  mdTag: number | null
}

export interface SplitResult {
  questions: SplitQuestion[]
  usedSolutionSection: boolean
  warnings: string[]
}

const MAX_CHARS_PER_QUESTION = 2200

// Chỉ bắt tiêu đề VIẾT HOA (vd "LỜI GIẢI CHI TIẾT"); không bắt dòng "Lời giải"/"Hướng dẫn giải" dưới từng câu
const SOLUTION_HEADING =
  /(L[ỜO]I\s+GI[ẢA]I\s+CHI\s+TI[ẾE]T|H[ƯU][ỚO]NG\s+D[ẪA]N\s+GI[ẢA]I\s+CHI\s+TI[ẾE]T|L[ỜO]I\s+GI[ẢA]I\s+THAM\s+KH[ẢA]O|ĐÁP\s+ÁN\s+VÀ\s+LỜI\s+GIẢI)/g

// Sau số phần phải là dấu câu, hết dòng hoặc chữ hoa — để không bắt câu văn như "phần a ta có", "Phần 1 có diện tích"
const PART_HEADING = /^\s*(?:PH[ẦA]N|Phần)\s+(IV|III|II|I|[1-4]|[A-D])(?=\s*[.:–-]|\s*$|\s+[\p{Lu}(])/u
// Tiêu đề không có "PHẦN + số": "A. TRẮC NGHIỆM", "II. TỰ LUẬN (3 điểm)", "PHẦN TỰ LUẬN" — chỉ nhận chữ HOA
const TYPE_HEADING =
  /^\s*(?:(?:IV|III|II|I|[1-4]|[A-D])\s*[.):–-]\s*)?(?:PHẦN\s+)?(?:CÂU\s+(?:HỎI\s+)?)?(?:TRẮC NGHIỆM|TỰ LUẬN|TRẢ LỜI NGẮN|ĐÚNG\s*[/-]?\s*SAI)(?!\p{L})/u
// "Câu 1." / "Câu 1:" / "Câu 5 [MĐ3]" — phân biệt hoa thường và bắt buộc có dấu . : hoặc nhãn [ ngay sau số,
// để KHÔNG bắt các dòng bảng đáp án như "Câu 1 2 3 4" hay "CÂU 1 CÂU 2 CÂU 3 CÂU 4"
const QUESTION_START = /^\s*Câu\s+(\d{1,2})\s*(?:[.:]|(?=\[)|(?=\([^)]{0,20}điểm))/
// Trong phần tự luận nhiều đề ghi "Bài 1." thay cho "Câu 1."
const ESSAY_START = /^\s*(?:Câu|Bài)\s+(\d{1,2})\s*(?:[.:]|(?=\[)|(?=\([^)]{0,20}điểm))/
const MD_TAG = /[[(]\s*M[ĐÐD]\s*([1-4])\s*[\])]/i

function romanToPart(s: string): PartNo {
  const u = s.toUpperCase()
  if (u === 'IV' || u === '4' || u === 'D') return 4
  if (u === 'III' || u === '3' || u === 'C') return 3
  if (u === 'II' || u === '2' || u === 'B') return 2
  return 1
}

/** Loại câu hỏi ghi trong tiêu đề phần; null nếu tiêu đề không nói rõ */
function typeFromHeading(s: string): PartNo | null {
  if (/tự luận/i.test(s)) return 4
  if (/trả lời ngắn|điền (?:đáp|khuyết|số)/i.test(s)) return 3
  if (/đúng\s*(?:[/,–-]|hoặc)?\s*sai/i.test(s)) return 2
  if (/trắc nghiệm|nhiều (?:phương án|lựa chọn)/i.test(s)) return 1
  return null
}

function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
}

interface RawQ {
  part: PartNo
  num: number
  lines: string[]
}

function parseBlock(text: string): RawQ[] {
  const lines = text.split('\n')
  const out: RawQ[] = []
  let part: PartNo = 1
  let explicitPartSinceLast = false
  let current: RawQ | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const ph = line.match(PART_HEADING)
    if (ph || TYPE_HEADING.test(line)) {
      // Tiêu đề có thể xuống dòng ("PHẦN IV." rồi mới tới "Tự luận")
      const next = lines[i + 1] ?? ''
      part = typeFromHeading(line) ?? (QUESTION_START.test(next) ? null : typeFromHeading(next)) ?? romanToPart(ph?.[1] ?? '')
      explicitPartSinceLast = true
      if (current) {
        out.push(current)
        current = null
      }
      continue
    }
    const qm: RegExpMatchArray | null = line.match(part === 4 ? ESSAY_START : QUESTION_START)
    if (qm) {
      const num = parseInt(qm[1], 10)
      if (current) out.push(current)
      // Đánh số quay lại 1 mà không có tiêu đề PHẦN → sang phần kế tiếp
      // (hết phần III hoặc tự luận mà gặp lại câu 1 → bắt đầu bản lời giải, quay về phần I)
      if (num === 1 && out.length > 0 && !explicitPartSinceLast) part = part >= 3 ? 1 : ((part + 1) as PartNo)
      explicitPartSinceLast = false
      current = { part, num, lines: [line] }
      continue
    }
    if (current) current.lines.push(line)
  }
  if (current) out.push(current)
  return out
}

function finalize(raw: RawQ[]): SplitQuestion[] {
  // Câu xuất hiện sau (thường là bản có lời giải) ghi đè câu xuất hiện trước.
  const map = new Map<string, SplitQuestion>()
  for (const q of raw) {
    const part = q.part
    let text = q.lines.join('\n').trim()
    if (text.length > MAX_CHARS_PER_QUESTION) text = text.slice(0, MAX_CHARS_PER_QUESTION) + ' …'
    const md = text.slice(0, 300).match(MD_TAG)
    map.set(`${part}-${q.num}`, { part, num: q.num, text, mdTag: md ? parseInt(md[1], 10) : null })
  }
  return [...map.values()].sort((a, b) => a.part - b.part || a.num - b.num)
}

export function splitQuestions(fullText: string): SplitResult {
  const text = normalize(fullText)
  const warnings: string[] = []

  // Tìm tiêu đề lời giải cuối cùng mà phía sau còn câu hỏi
  let solutionStart = -1
  for (const m of text.matchAll(SOLUTION_HEADING)) {
    const after = text.slice(m.index! + m[0].length)
    if (/\n\s*C[âa]u\s+1\s*[.:[]/i.test(after)) solutionStart = m.index!
  }

  let usedSolutionSection = false
  let raw: RawQ[] = []
  if (solutionStart >= 0) {
    raw = parseBlock(text.slice(solutionStart))
    usedSolutionSection = raw.length > 0
  }
  if (!usedSolutionSection) raw = parseBlock(text)

  const questions = finalize(raw)

  // Kiểm tra số câu liên tục trong từng phần
  for (const p of [1, 2, 3, 4] as PartNo[]) {
    const nums = questions.filter((q) => q.part === p).map((q) => q.num)
    if (nums.length === 0) continue
    const max = Math.max(...nums)
    const missing: number[] = []
    for (let i = Math.min(...nums); i <= max; i++) if (!nums.includes(i)) missing.push(i)
    if (missing.length) warnings.push(`Phần ${p}: không tách được câu ${missing.join(', ')}.`)
  }
  return { questions, usedSolutionSection, warnings }
}
