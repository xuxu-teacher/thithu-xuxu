import JSZip from 'jszip'
import { MCQOption, ParsedImage, QuestionPart, TrueFalseOption } from '../types'
import { cleanShortAnswerText } from './scoring'
import { shrinkDataUrl } from './shrinkImage'
import { replaceOmmlWithLatex } from './ommlToLatex'

/**
 * ĐỌC FILE WORD (.docx) THÀNH CÂU HỎI CÓ CẤU TRÚC
 * ================================================
 * Port lại từ bộ parser "taodeword" (v10) — đọc trực tiếp XML bên trong file
 * .docx (không qua mammoth.js) nên giữ được nhiều thông tin định dạng hơn:
 *
 *  - Tự tách 4 phần đề thi: PHẦN 1 (trắc nghiệm), PHẦN 2 (đúng/sai 4 ý),
 *    PHẦN 3 (trả lời ngắn), PHẦN 4 (tự luận — đề khối 10, 11) — theo các tiêu
 *    đề thường dùng trong đề thi VN. Câu tự luận tự nhận điểm qua "(1,0 điểm)"
 *    và nhận lời giải/hướng dẫn chấm sau dòng "Lời giải" / "Hướng dẫn chấm".
 *  - Tự nhận đáp án đúng của câu trắc nghiệm qua chữ "Chọn A/B/C/D" trong lời
 *    giải, HOẶC qua việc GẠCH CHÂN đáp án đúng ngay trong Word.
 *  - Tự nhận các ý đúng của câu Đúng/Sai qua việc GẠCH CHÂN ý đó trong Word —
 *    giáo viên soạn đề trong Word như bình thường, chỉ cần bôi đen ý đúng và
 *    bấm Underline (Ctrl+U), không cần thao tác gì thêm trên web.
 *  - Tự nhận đáp án câu trả lời ngắn qua dòng "Đáp án: ...".
 *  - Giữ nguyên mọi hình ảnh (kể cả hình vẽ, biểu đồ) bằng cách nhúng base64.
 *  - Công thức toán gõ bằng LaTeX trực tiếp trong Word (đặt trong $...$ hoặc
 *    $$...$$) được giữ nguyên để MathJax render ở phía web.
 *
 * CÔNG THỨC EQUATION CỦA WORD (Insert > Equation, OMML): chuyển sang LaTeX ngay trên
 * trình duyệt (ommlToLatex.ts), không cần máy chủ.
 *
 * CÔNG THỨC MATHTYPE (đối tượng OLE):
 * Nếu công thức được chèn bằng công cụ MathType (không phải gõ LaTeX, không
 * phải Insert > Equation của Word), nó nằm trong file Word dưới dạng đối
 * tượng OLE nhị phân — trình duyệt không tự đọc được. Cách xử lý:
 *   1) Cấu hình biến môi trường VITE_MATHTYPE_SERVER_URL trỏ tới một máy chủ
 *      chuyển đổi OLE → LaTeX riêng (nếu bạn đã có sẵn từ dự án trước). Khi
 *      đó công thức MathType sẽ tự động được chuyển đúng và hiển thị chính
 *      xác.
 *   2) Nếu KHÔNG có máy chủ này, cách ổn định nhất là: trong Word, chuyển
 *      công thức MathType sang ảnh (MathType > Convert Equations > Image)
 *      rồi chèn lại — ảnh sẽ luôn được giữ nguyên 100% dù không có máy chủ.
 */

// ============================================================
// CẤU HÌNH MÁY CHỦ MATHTYPE (tùy chọn)
// ============================================================
// QUAN TRỌNG: phải viết đúng "import.meta.env.VITE_..." — KHÔNG dùng "?."
// (optional chaining) ở đây. Vite chỉ thay giá trị thật vào lúc build khi
// gặp đúng cú pháp này; viết kiểu (import.meta as any)?.env?.KEY sẽ luôn ra
// rỗng dù biến môi trường đã cấu hình đúng trên Vercel.
const MATHTYPE_SERVER_URL: string = import.meta.env.VITE_MATHTYPE_SERVER_URL || ''

export interface DraftQuestionData {
  key: string
  order_index: number
  part: QuestionPart
  content_html: string
  options: MCQOption[] | TrueFalseOption[]
  correct_answer: string
  explanation_html: string
  points: number
  needsReview: boolean // câu tự luận / chưa chắc chắn đáp án -> giáo viên nên rà lại
}

interface ParagraphData {
  text: string
  imageRIds: string[]
  hasUnderline: boolean
  underlinedSegments: string[]
}

type RawQType = 'multiple_choice' | 'true_false' | 'short_answer' | 'writing' | 'essay'

interface RawOption {
  letter: string
  text: string
  isCorrect?: boolean
}

interface RawQuestion {
  number: number
  part: 1 | 2 | 3 | 4
  type: RawQType
  text: string
  options: RawOption[]
  correctAnswer: string | null
  solution: string
  images: ParsedImage[]
  solutionImages: ParsedImage[]
  points?: number // câu tự luận: điểm đọc từ "(1,0 điểm)"
  answerConflict?: boolean // nguồn đáp án mâu thuẫn (VD gạch chân B nhưng lời giải ghi "Chọn C") -> GV rà lại
}

// ============================================================
// NHẬN DIỆN ĐÁP ÁN GHI TRONG LỜI GIẢI
// ============================================================
/**
 * "Chọn A", "Chọn đáp án B", "Chọn phương án C.", "Đáp án: D" -> 'A'..'D'.
 * SỬA LỖI CŨ: regex /Chọn\s*([A-D])/i (không phân biệt hoa thường, không chặn chữ phía sau)
 * bắt nhầm câu văn trong ĐỀ BÀI như "Chọn bất kỳ..." -> B, "Chọn các số..." -> C,
 * rồi còn bỏ luôn dòng đó khỏi nội dung câu hỏi. Giờ chỉ nhận chữ IN HOA đứng riêng,
 * và chỉ nhận trong lời giải hoặc trên một dòng ngắn chỉ ghi đáp án.
 */
const CHON_ANSWER_RE =
  /(?:^|[\s.:;,(])(?:[Cc]h(?:ọn|on)\s*(?:(?:đáp|dap)\s*(?:án|an)|(?:phương|phuong)\s*(?:án|an))?|[ĐđDd](?:áp|ap)\s*(?:án|an)\s*[:.]?)\s*([A-D])(?![\p{L}\p{N}])/gu

function matchChonAnswer(text: string, inSolution: boolean): string | null {
  const t = text.replace(/<\/?u>/g, '').trim()
  // Ngoài lời giải: chỉ nhận dòng ngắn kiểu "Chọn B." / "Đáp án: B" (không phải câu văn của đề)
  if (!inSolution && t.length > 24) return null
  const all = Array.from(t.matchAll(CHON_ANSWER_RE))
  return all.length > 0 ? all[all.length - 1][1] : null // lần "Chọn X" cuối cùng = kết luận
}

/** Đáp án Đúng/Sai ghi trong lời giải: "a) Đúng", "b. Sai", "c - Đ", "Ý d sai" -> {a:true,...} */
function parseTfFromSolution(solution: string): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  const re = /(?:^|[\s(;,.|])(?:[ýÝ]\s*)?([a-d])\s*[).:\-–]?\s*(Đúng|Sai|ĐÚNG|SAI|đúng|sai|Đ|S)(?![\p{L}\p{N}])/gu
  let m: RegExpExecArray | null
  while ((m = re.exec(solution)) !== null) {
    const v = m[2].toLowerCase()
    if (out[m[1]] === undefined) out[m[1]] = v === 'đúng' || v === 'đ'
  }
  return out
}

// ============================================================
// CHUẨN HÓA VĂN BẢN
// ============================================================
function normalizeVietnamese(text: string): string {
  return text ? text.normalize('NFC') : ''
}

function normalizeLatex(text: string): string {
  if (!text) return ''
  let s = text
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, '$$$$1$$$$')
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$')
  s = s.replace(/\\begin\{align\*?\}/g, '\\begin{aligned}')
  s = s.replace(/\\end\{align\*?\}/g, '\\end{aligned}')
  s = s.replace(/\${3,}/g, '$$')
  s = s.replace(/[ \t]+/g, ' ')
  s = s.replace(/\n{3,}/g, '\n\n')
  return s.trim()
}

function escapeHtmlPreserveLaTeX(text: string): string {
  if (!text) return ''
  const blocks: string[] = []
  const protect = (m: string): string => {
    blocks.push(m)
    return `__LB_${blocks.length - 1}__`
  }
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, protect)
  text = text.replace(/\$(?!\$)([\s\S]*?)\$(?!\$)/g, protect)
  text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  for (let i = 0; i < blocks.length; i++) text = text.replace(`__LB_${i}__`, blocks[i])
  return text.replace(/\n/g, '<br/>')
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

// ============================================================
// TRÍCH XUẤT ẢNH TỪ FILE WORD
// ============================================================
async function extractImages(
  zip: JSZip
): Promise<{ images: ParsedImage[]; imageRelMap: Map<string, string> }> {
  const images: ParsedImage[] = []
  const imageRelMap = new Map<string, string>()

  try {
    const relsContent = await zip.file('word/_rels/document.xml.rels')?.async('string')
    if (relsContent) {
      const relPattern = /Id="(rId\d+)"[^>]*Target="([^"]+)"/g
      let match: RegExpExecArray | null
      while ((match = relPattern.exec(relsContent)) !== null) {
        const target = match[2]
        if (target.includes('media/')) imageRelMap.set(match[1], target.split('/').pop() || '')
      }
    }

    for (const [filePath, entry] of Object.entries(zip.files)) {
      if (filePath.startsWith('word/media/') && !entry.dir) {
        const filename = filePath.split('/').pop() || ''
        const data = await entry.async('base64')
        const ext = filename.split('.').pop()?.toLowerCase() || ''
        const types: Record<string, string> = {
          png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
          gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
        }
        let rId = ''
        for (const [rid, fname] of imageRelMap.entries()) {
          if (fname === filename) { rId = rid; break }
        }
        images.push({
          id: `img_${images.length}`, filename, base64: data,
          contentType: types[ext] || 'image/png', rId,
        })
      }
    }
  } catch (err) {
    console.warn('[docxParser] Lỗi khi trích xuất ảnh:', err)
  }
  return { images, imageRelMap }
}

/** Ảnh nhúng quá nặng (ảnh chụp/scan) -> thu nhỏ. Hình nhỏ, hình vẽ gọn giữ nguyên bản gốc. */
async function shrinkLargeImages(images: Set<ParsedImage>): Promise<void> {
  for (const img of images) {
    const before = `data:${img.contentType};base64,${img.base64}`
    const after = await shrinkDataUrl(before)
    if (after === before) continue
    img.base64 = after.slice(after.indexOf(',') + 1)
    img.contentType = 'image/jpeg'
  }
}

// ============================================================
// TRÍCH XUẤT + CHUYỂN ĐỔI CÔNG THỨC MATHTYPE (OLE) — TÙY CHỌN
// ============================================================
async function extractOleItems(zip: JSZip): Promise<Array<{ id: string; ole_b64: string }>> {
  const relsContent = await zip.file('word/_rels/document.xml.rels')?.async('string')
  if (!relsContent) return []

  const ridToPath = new Map<string, string>()
  const re = /<Relationship\b[^>]*\bId="(rId\d+)"[^>]*\bType="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(relsContent)) !== null) {
    const type = (m[2] || '').toLowerCase()
    const target = (m[3] || '').replace(/^\.?\//, '')
    if (target.toLowerCase().endsWith('.bin') && type.includes('oleobject')) {
      ridToPath.set(m[1], 'word/' + target)
    }
  }

  const items: Array<{ id: string; ole_b64: string }> = []
  for (const [rId, filePath] of ridToPath.entries()) {
    const f = zip.file(filePath)
    if (f) items.push({ id: rId, ole_b64: await f.async('base64') })
  }
  return items
}

// Gửi tối đa từng đợt nhỏ 1 lần — file có hàng trăm công thức (OLE) gửi
// hết trong 1 request rất dễ bị timeout hoặc vượt giới hạn payload của
// máy chủ chuyển đổi, khiến một phần công thức (thường là công thức phức
// tạp hơn, ví dụ có ký hiệu vectơ) bị rớt mất mà không báo lỗi rõ ràng.
const OLE_BATCH_SIZE = 40

async function postOleBatch(
  batch: Array<{ id: string; ole_b64: string }>,
  serverUrl: string
): Promise<Map<string, string>> {
  const res = await fetch(`${serverUrl}/v1/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: batch, wrap: true }),
  })
  if (!res.ok) throw new Error(`Máy chủ MathType trả về lỗi ${res.status}`)
  const data = await res.json()
  const out = new Map<string, string>()
  for (const r of data.results || []) {
    if (r.id && r.latex && !r.error) out.set(r.id, r.latex.trim())
  }
  return out
}

async function postOleBatchWithRetry(
  batch: Array<{ id: string; ole_b64: string }>,
  serverUrl: string,
  attempts: number
): Promise<Map<string, string>> {
  let lastErr: unknown
  for (let a = 1; a <= attempts; a++) {
    try {
      return await postOleBatch(batch, serverUrl)
    } catch (e) {
      lastErr = e
      if (a < attempts) await new Promise((r) => setTimeout(r, 1500 * a))
    }
  }
  throw lastErr
}

/**
 * Chuyển công thức OLE -> LaTeX theo từng đợt nhỏ. Đợt nào lỗi (máy chủ
 * "ngủ đông", quá tải, timeout...) được THỬ LẠI vài lần rồi chia nhỏ hơn nữa
 * — trước đây 1 đợt lỗi là mất trắng toàn bộ công thức của đợt đó (hiện ra
 * chỗ trống trong đề), giờ chỉ mất khi máy chủ thật sự không chuyển được.
 */
async function convertOleToLatex(
  items: Array<{ id: string; ole_b64: string }>,
  serverUrl: string
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (!items.length || !serverUrl) return map
  const merge = (m: Map<string, string>) => m.forEach((v, k) => map.set(k, v))

  for (let i = 0; i < items.length; i += OLE_BATCH_SIZE) {
    const batch = items.slice(i, i + OLE_BATCH_SIZE)
    try {
      merge(await postOleBatchWithRetry(batch, serverUrl, 3))
    } catch (e) {
      console.warn('[docxParser] 1 đợt chuyển đổi OLE lỗi sau nhiều lần thử, chia nhỏ để thử lại:', e)
      for (let j = 0; j < batch.length; j += 5) {
        try {
          merge(await postOleBatchWithRetry(batch.slice(j, j + 5), serverUrl, 2))
        } catch {
          /* bỏ qua các công thức thật sự không chuyển được */
        }
      }
    }
  }

  // Lượt bù: các công thức máy chủ trả về rỗng lần đầu -> thử lại 1 lần.
  const missing = items.filter((it) => !map.has(it.id))
  for (let i = 0; i < missing.length; i += 10) {
    try {
      merge(await postOleBatchWithRetry(missing.slice(i, i + 10), serverUrl, 1))
    } catch {
      /* giữ nguyên trống */
    }
  }
  return map
}

/**
 * Trả về sẵn bản đồ (rId công thức OLE -> LaTeX đã chuyển đổi) cho 1 file
 * đã mở sẵn dưới dạng JSZip — dùng lại được ở NHIỀU nơi khác ngoài
 * parseWordExam (VD: docxSplice.ts cho các công cụ "Chuẩn hóa Word"), để
 * không phải viết lại logic gọi máy chủ MathType nhiều lần. Nếu không có
 * công thức OLE nào hoặc chưa cấu hình máy chủ, trả về Map rỗng ngay,
 * không tốn thời gian gọi mạng.
 */
export async function getOleLatexMap(zip: JSZip): Promise<Map<string, string>> {
  const oleItems = await extractOleItems(zip)
  if (oleItems.length === 0 || !MATHTYPE_SERVER_URL) return new Map()
  return convertOleToLatex(oleItems, MATHTYPE_SERVER_URL)
}

// ============================================================
// TRÍCH XUẤT ĐOẠN VĂN (PARAGRAPH) TỪ XML THÔ — GIỮ THÔNG TIN GẠCH CHÂN
// ============================================================
function extractParagraphsRaw(
  documentXml: string,
  oleLatexMap: Map<string, string>,
  markUnderline = false,
): ParagraphData[] {
  const paragraphs: ParagraphData[] = []
  const paraRe = /<w:p\b[\s\S]*?<\/w:p>/g
  const runRe = /<w:r\b[\s\S]*?<\/w:r>/g

  let pm: RegExpExecArray | null
  while ((pm = paraRe.exec(documentXml)) !== null) {
    const pXml = pm[0]
    let text = ''
    let hasUnderline = false
    const underlinedSegments: string[] = []
    const imageRIds: string[] = []

    let rm: RegExpExecArray | null
    runRe.lastIndex = 0
    while ((rm = runRe.exec(pXml)) !== null) {
      const runXml = rm[0]
      const rPrBlock = runXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/)?.[0] ?? ''
      // <w:u w:val="none"/> nghĩa là TẮT gạch chân (Word ghi khi bỏ gạch chân khỏi chữ có sẵn kiểu)
      const isUnderlined = /<w:u\b(?![^>]*w:val="none")/.test(rPrBlock)

      // Đọc chữ, dấu Tab, xuống dòng THEO ĐÚNG THỨ TỰ trong run. Trước đây Tab/xuống dòng
      // luôn bị dồn xuống cuối run -> "A. 1<Tab>B. 4" thành "A. 1B. 4" (không tách được phương án).
      let runText = ''
      let wm: RegExpExecArray | null
      const tokRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<m:t\b[^>]*>([\s\S]*?)<\/m:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g
      while ((wm = tokRe.exec(runXml)) !== null) {
        if (wm[1] !== undefined) runText += decodeXmlEntities(wm[1])
        else if (wm[2] !== undefined) runText += wm[2]
        else if (wm[0].startsWith('<w:tab')) runText += '\t'
        else runText += '\n'
      }

      const oleM = runXml.match(/<o:OLEObject\b[^>]+r:id="(rId\d+)"/)
      if (oleM) {
        const latex = oleLatexMap.get(oleM[1]) ?? ''
        if (latex) runText += ` ${latex} `
      }

      const runForImages = runXml.replace(/<w:object\b[\s\S]*?<\/w:object>/g, '')
      const blipRe = /r:embed="(rId\d+)"/g
      while ((wm = blipRe.exec(runForImages)) !== null) {
        if (!imageRIds.includes(wm[1])) imageRIds.push(wm[1])
      }
      const vImgRe = /(?:r:id|o:relid)="(rId\d+)"/g
      while ((wm = vImgRe.exec(runForImages)) !== null) {
        if (!imageRIds.includes(wm[1])) imageRIds.push(wm[1])
      }

      if (isUnderlined && runText.trim()) {
        hasUnderline = true
        underlinedSegments.push(runText.trim())
      }
      // Chế độ "giữ gạch chân": bọc đúng đoạn chữ được gạch chân trong thẻ <u>
      // (VD chỉ chữ "A" của phương án đúng) để về sau tách dòng/hiển thị vẫn
      // biết chính xác CHỖ NÀO được gạch chân, thay vì gạch cả đoạn.
      if (markUnderline && isUnderlined && runText.trim()) {
        const mm = runText.match(/^(\s*)([\s\S]*?)(\s*)$/)
        if (mm) runText = `${mm[1]}<u>${mm[2]}</u>${mm[3]}`
      }
      // Hai công thức đứng sát nhau: "$a$$b$" sẽ bị hiểu nhầm là công thức riêng dòng
      if (text.endsWith('$') && runText.startsWith('$')) text += ' '
      text += runText
    }

    text = normalizeVietnamese(text.trim())
    text = normalizeLatex(text)
    text = text.replace(/[ \t]*\n[ \t]*/g, '\n').trim()
    if (markUnderline) text = text.replace(/<\/u>(\s*)<u>/g, '$1')

    if (text || imageRIds.length > 0) {
      paragraphs.push({ text, imageRIds, hasUnderline, underlinedSegments })
    }
  }
  return paragraphs
}

// ============================================================
// NHẬN DIỆN RANH GIỚI PHẦN 1 / 2 / 3
// ============================================================
function detectSections(paragraphs: ParagraphData[]) {
  const p1 = [/PHẦN\s*1/i, /PHAN\s*1/i, /PHẦN\s+I[.\s]/i, /I\.\s*TRẮC\s*NGHIỆM/i, /I\.\s*TRAC\s*NGHIEM/i]
  const p2 = [/PHẦN\s*2/i, /PHAN\s*2/i, /PHẦN\s+II[.\s]/i, /II\.\s*ĐÚNG\s*SAI/i, /ĐÚNG\s*SAI/i, /DUNG\s*SAI/i]
  const p3 = [/PHẦN\s*3/i, /PHAN\s*3/i, /PHẦN\s+III[.\s]/i, /III\.\s*TRẢ\s*LỜI/i, /TRẢ\s*LỜI\s*NGẮN/i, /TRA\s*LOI\s*NGAN/i]
  // Phần 4 chỉ nhận ở ĐẦU đoạn (tránh nhầm chữ "tự luận" nằm giữa câu văn)
  const p4 = [/^\s*PH(?:Ầ|A)N\s*(?:4|IV)\b/i, /^\s*IV\s*[.:)]\s*T(?:Ự|U)\s*LU(?:Ậ|A)N/i, /^\s*T(?:Ự|U)\s*LU(?:Ậ|A)N\s*(?:[(:.]|$)/i]

  let part1Start = -1
  let part2Start = -1
  let part3Start = -1
  let part4Start = -1
  for (let i = 0; i < paragraphs.length; i++) {
    const t = paragraphs[i].text
    if (part1Start === -1 && p1.some((re) => re.test(t))) part1Start = i
    if (part2Start === -1 && i > part1Start && p2.some((re) => re.test(t))) part2Start = i
    if (part3Start === -1 && i > Math.max(part1Start, part2Start) && p3.some((re) => re.test(t))) part3Start = i
    if (part4Start === -1 && i > Math.max(part1Start, part2Start, part3Start) && p4.some((re) => re.test(t))) part4Start = i
  }
  if (part1Start === -1) part1Start = 0

  // Phần nào vắng mặt -> rỗng; mỗi phần kết thúc ở đầu phần KẾ TIẾP có mặt
  // (trước đây thiếu Phần 2 thì Phần 1 "nuốt" luôn cả Phần 3).
  const n = paragraphs.length
  const starts = [part1Start, part2Start, part3Start, part4Start]
  const endOf = (k: number) => {
    for (let j = k + 1; j < starts.length; j++) if (starts[j] !== -1) return starts[j]
    return n
  }
  const range = (k: number) => (starts[k] === -1 ? { start: n, end: n } : { start: starts[k], end: endOf(k) })
  return { part1: range(0), part2: range(1), part3: range(2), part4: range(3) }
}

// ============================================================
// PHÂN TÍCH ĐÁP ÁN A/B/C/D — an toàn với công thức LaTeX bên trong
// ============================================================
const OPTION_LETTERS = ['A', 'B', 'C', 'D']

/**
 * Tìm các mốc "A." "B." "C." "D." liên tiếp trên CÙNG 1 dòng (bỏ qua chữ nằm trong $...$).
 * Sửa lỗi cũ: regex kiểm tra ký tự đứng trước bị viết thừa dấu "]" nên không bao giờ khớp
 * -> 4 phương án viết trên 1 dòng bị dồn hết vào phương án A. Chỉ nhận chữ IN HOA để
 * tránh nhầm với ý a), b) hoặc tên điểm viết thường.
 */
function findOptionMarkers(text: string, startLetter: string = 'A') {
  const letters = OPTION_LETTERS.slice(Math.max(0, OPTION_LETTERS.indexOf(startLetter)))
  const result: Array<{ markerStart: number; contentStart: number }> = []
  let inDollar = false
  let letterIdx = 0

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && (i === 0 || text[i - 1] !== '\\')) inDollar = !inDollar
    if (!inDollar && letterIdx < letters.length) {
      const letter = letters[letterIdx]
      const charMatch = text[i] === letter
      const prevOk = i === 0 || /[\s$.)\]]/.test(text[i - 1])
      const next = i + 1 < text.length ? text[i + 1] : ''
      const nextOk = next === '.' || next === ')'
      if (charMatch && prevOk && nextOk) {
        let contentStart = i + 2
        while (contentStart < text.length && text[contentStart] === ' ') contentStart++
        result.push({ markerStart: i, contentStart })
        letterIdx++
        i = contentStart - 1
      }
    }
  }
  return result
}

/**
 * Dòng chứa từ 2 phương án trở lên ("A. .. B. .. C. .. D. .." hoặc 2 dòng "A. .. B. .." /
 * "C. .. D. .."). Trả về null nếu dòng chỉ có 1 phương án hoặc có phương án rỗng.
 */
function parseSingleLineOptions(text: string): RawOption[] | null {
  const t = text.trim()
  const m = t.match(/^([A-D])\s*[.)]/)
  if (!m) return null
  const markers = findOptionMarkers(t, m[1])
  if (markers.length < 2) return null
  const letters = OPTION_LETTERS.slice(OPTION_LETTERS.indexOf(m[1]))
  const opts: RawOption[] = markers.map((mk, i) => ({
    letter: letters[i],
    text: t
      .slice(mk.contentStart, i < markers.length - 1 ? markers[i + 1].markerStart : t.length)
      .trim()
      .replace(/\.\s*$/, '')
      .trim(),
  }))
  return opts.every((o) => o.text !== '') ? opts : null
}

function isSingleLineOptionPara(text: string): boolean {
  return parseSingleLineOptions(text) !== null
}

/** Phần chữ viết ngay sau "Lời giải:" trên cùng dòng (trước đây bị bỏ mất). */
function inlineSolution(text: string): string[] {
  const rest = text.replace(/^L(?:ời|oi)\s*gi(?:ải|ai)(?:\s*chi\s*ti(?:ết|et))?\s*[.:]?\s*/i, '').trim()
  return rest ? [rest] : []
}

// ============================================================
// PHẦN 1: TRẮC NGHIỆM NHIỀU LỰA CHỌN
// ============================================================
function parsePart1(paragraphs: ParagraphData[], startIdx: number, endIdx: number, images: ParsedImage[]): RawQuestion[] {
  if (startIdx < 0 || endIdx <= startIdx) return []
  const questions: RawQuestion[] = []
  let currentQ: RawQuestion | null = null
  let collectingContent = false
  let contentBuffer: string[] = []
  let inSolution = false
  let solutionBuffer: string[] = []
  let currentUnderlinedLetters: string[] = []
  let currentOptionIdx = -1
  let startedOptions = false

  const qCauPattern = /^C(?:âu|au)\s*(\d+)\s*[.:]\s*(.*)/i
  const optionPattern = /^\s*([A-D])\s*[.)]\s*(.*)/i
  const SECTION_RE = /PHẦN\s*\d|PHAN\s*\d|Trắc\s*nghiệm|Trac\s*nghiem/i
  const SOLUTION_RE = /^L(?:ời|oi)\s*gi(?:ải|ai)/i

  function attachImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.images.find((im) => im.id === img.id)) q.images.push(img)
    }
  }
  function attachSolutionImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.solutionImages.find((im) => im.id === img.id)) q.solutionImages.push(img)
    }
  }

  function flush() {
    if (!currentQ) return
    if (contentBuffer.length > 0 && !currentQ.text) currentQ.text = contentBuffer.join(' ').trim()
    if (solutionBuffer.length > 0) currentQ.solution = solutionBuffer.join('\n').trim()
    // Chỉ tính các chữ cái phương án A–D được gạch chân (không tính chữ gạch chân trong đề bài)
    const underlined = Array.from(new Set(currentUnderlinedLetters.map((l) => l.toUpperCase()).filter((l) => /^[A-D]$/.test(l))))
    if (!currentQ.correctAnswer && underlined.length > 0) currentQ.correctAnswer = underlined[0]
    // Gạch chân nhiều phương án, hoặc gạch chân khác với "Chọn X" trong lời giải -> GV rà lại
    if (underlined.length > 1 || (underlined.length === 1 && currentQ.correctAnswer !== underlined[0]))
      currentQ.answerConflict = true
    if (currentQ.text) questions.push(currentQ)
  }

  for (let i = startIdx; i < endIdx; i++) {
    const para = paragraphs[i]
    const text = para.text
    if (!text && para.imageRIds.length === 0) continue
    if (SECTION_RE.test(text)) continue

    const cauM = text.match(qCauPattern)
    if (cauM) {
      flush()
      currentQ = {
        number: parseInt(cauM[1]), part: 1, type: 'multiple_choice',
        text: '', options: [], correctAnswer: null, solution: '', images: [], solutionImages: [],
      }
      collectingContent = true
      inSolution = false
      contentBuffer = cauM[2].trim() ? [cauM[2].trim()] : []
      solutionBuffer = []
      currentUnderlinedLetters = []
      currentOptionIdx = -1
      startedOptions = false
      attachImages(currentQ, para.imageRIds)
      continue
    }
    if (!currentQ) continue
    const q = currentQ

    if (SOLUTION_RE.test(text)) {
      if (contentBuffer.length > 0 && !q.text) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      collectingContent = false; inSolution = true; solutionBuffer = inlineSolution(text)
      // "Lời giải: ... Chọn B" viết cùng dòng
      const inline = matchChonAnswer(text, true)
      if (inline) q.correctAnswer = inline
      if (para.imageRIds.length > 0) attachSolutionImages(q, para.imageRIds)
      continue
    }
    const chon = matchChonAnswer(text, inSolution)
    if (chon) {
      // Lấy đáp án "Chọn X" cuối cùng trong lời giải; dòng vẫn được giữ trong lời giải
      q.correctAnswer = chon
      if (inSolution) solutionBuffer.push(text)
      continue
    }

    if (collectingContent && isSingleLineOptionPara(text)) {
      if (q.options.length === 0 && contentBuffer.length > 0) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      const opts = parseSingleLineOptions(text)
      if (opts) {
        for (const o of opts) if (!q.options.some((x) => x.letter === o.letter)) q.options.push(o)
        startedOptions = true; currentOptionIdx = q.options.length - 1
        // Gạch chân trên dòng chứa cả 4 phương án: xác định đúng phương án được gạch
        // (trước đây đẩy cả A, B, C, D vào -> luôn nhận nhầm đáp án A).
        if (para.hasUnderline) {
          const segs = para.underlinedSegments.map((x) => x.replace(/<\/?u>/g, '').trim()).filter(Boolean)
          let hit = false
          for (const seg of segs) {
            const m = seg.match(/^([A-D])\s*(?:[.)]|$)/i)
            if (m) { currentUnderlinedLetters.push(m[1].toUpperCase()); hit = true }
          }
          if (!hit) {
            for (const seg of segs) {
              const o = opts.find((op) => op.text && (op.text === seg || (seg.length >= 2 && op.text.includes(seg))))
              if (o) { currentUnderlinedLetters.push(o.letter); hit = true; break }
            }
          }
        }
        attachImages(q, para.imageRIds)
        continue
      }
    }

    const optM = text.match(optionPattern)
    if (optM && collectingContent) {
      if (q.options.length === 0 && contentBuffer.length > 0) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      const letter = optM[1].toUpperCase()
      q.options.push({ letter, text: (optM[2] || '').trim() })
      currentOptionIdx = q.options.length - 1
      startedOptions = true
      if (para.hasUnderline) currentUnderlinedLetters.push(letter)
      continue
    }

    if (collectingContent && startedOptions && currentOptionIdx >= 0 && text && !inSolution) {
      if (!/^H(?:ình|inh)\s*\d+/i.test(text)) {
        q.options[currentOptionIdx].text = (q.options[currentOptionIdx].text + ' ' + text).trim()
        if (para.hasUnderline) currentUnderlinedLetters.push(q.options[currentOptionIdx].letter)
      }
      attachImages(q, para.imageRIds)
      continue
    }

    if (collectingContent && text && !inSolution && !startedOptions) {
      if (/^H(?:ình|inh)\s*\d+/i.test(text)) { attachImages(q, para.imageRIds); continue }
      contentBuffer.push(text)
    }
    if (inSolution && text && !/^H(?:ình|inh)\s*\d+/i.test(text)) solutionBuffer.push(text)
    if (para.imageRIds.length > 0) {
      if (inSolution) attachSolutionImages(q, para.imageRIds)
      else attachImages(q, para.imageRIds)
    }
  }
  flush()
  questions.sort((a, b) => a.number - b.number)
  return questions
}

// ============================================================
// PHẦN 2: ĐÚNG / SAI (4 Ý a, b, c, d)
// ============================================================
function parsePart2(paragraphs: ParagraphData[], startIdx: number, endIdx: number, images: ParsedImage[]): RawQuestion[] {
  if (startIdx < 0 || startIdx >= paragraphs.length) return []
  const questions: RawQuestion[] = []
  let currentQ: RawQuestion | null = null
  let collectingContent = false
  let contentBuffer: string[] = []
  let inSolution = false
  let solutionBuffer: string[] = []
  let currentStmtIdx = -1
  let startedStatements = false

  const qPattern = /^C(?:âu|au)\s*(\d+)\s*[.:]\s*(.*)/i
  const stmtPattern = /^\s*([a-d])\s*[).]\s*(.*)/i
  const SECTION_RE = /PHẦN\s*\d|PHAN\s*\d/i
  const SOLUTION_RE = /^L(?:ời|oi)\s*gi(?:ải|ai)/i

  function attachImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.images.find((im) => im.id === img.id)) q.images.push(img)
    }
  }

  function attachSolutionImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.solutionImages.find((im) => im.id === img.id)) q.solutionImages.push(img)
    }
  }

  function flush() {
    if (!currentQ) return
    if (contentBuffer.length > 0 && !currentQ.text) currentQ.text = contentBuffer.join(' ').trim()
    if (solutionBuffer.length > 0) currentQ.solution = solutionBuffer.join(' ').trim()
    // Không gạch chân ý nào -> thử đọc đáp án ghi trong lời giải ("a) Đúng  b) Sai ...")
    if (!currentQ.options.some((o) => o.isCorrect) && currentQ.solution) {
      const fromSol = parseTfFromSolution(currentQ.solution)
      const keys = Object.keys(fromSol)
      if (keys.length > 0) {
        for (const o of currentQ.options) if (fromSol[o.letter] !== undefined) o.isCorrect = fromSol[o.letter]
        // Lời giải không nêu đủ 4 ý -> GV rà lại
        if (currentQ.options.some((o) => fromSol[o.letter] === undefined)) currentQ.answerConflict = true
        currentQ.correctAnswer = 'from_solution'
      }
    }
    if (currentQ.text) questions.push(currentQ)
  }

  for (let i = startIdx; i < endIdx; i++) {
    const para = paragraphs[i]
    const text = para.text
    if (!text && para.imageRIds.length === 0) continue
    if (SECTION_RE.test(text)) continue

    const qM = text.match(qPattern)
    if (qM) {
      flush()
      currentQ = {
        number: parseInt(qM[1]), part: 2, type: 'true_false',
        text: '', options: [], correctAnswer: null, solution: '', images: [], solutionImages: [],
      }
      collectingContent = true; inSolution = false
      contentBuffer = qM[2].trim() ? [qM[2].trim()] : []
      solutionBuffer = []
      currentStmtIdx = -1; startedStatements = false
      attachImages(currentQ, para.imageRIds)
      continue
    }
    if (!currentQ) continue
    const q = currentQ

    if (SOLUTION_RE.test(text)) {
      if (contentBuffer.length > 0 && !q.text) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      collectingContent = false; inSolution = true; solutionBuffer = inlineSolution(text)
      attachSolutionImages(q, para.imageRIds)
      continue
    }

    const stmtM = text.match(stmtPattern)
    if (stmtM && collectingContent) {
      if (q.options.length === 0 && contentBuffer.length > 0) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      const letter = stmtM[1].toLowerCase()
      q.options.push({ letter, text: (stmtM[2] || '').trim(), isCorrect: para.hasUnderline })
      currentStmtIdx = q.options.length - 1
      startedStatements = true
      continue
    }

    if (collectingContent && startedStatements && currentStmtIdx >= 0 && text && !inSolution) {
      if (!/^H(?:ình|inh)\s*\d+/i.test(text)) {
        q.options[currentStmtIdx].text = (q.options[currentStmtIdx].text + ' ' + text).trim()
        if (para.hasUnderline) q.options[currentStmtIdx].isCorrect = true
      }
      attachImages(q, para.imageRIds)
      continue
    }

    if (collectingContent && text && !inSolution && !startedStatements) {
      if (!/^H(?:ình|inh)\s*\d+/i.test(text)) contentBuffer.push(text)
    }
    if (inSolution && text && !/^H(?:ình|inh)\s*\d+/i.test(text)) solutionBuffer.push(text)
    if (para.imageRIds.length > 0) (inSolution ? attachSolutionImages : attachImages)(q, para.imageRIds)
  }
  flush()

  questions.sort((a, b) => a.number - b.number)
  return questions
}

// ============================================================
// PHẦN 3: TRẢ LỜI NGẮN
// ============================================================
function parsePart3(paragraphs: ParagraphData[], startIdx: number, endIdx: number, images: ParsedImage[]): RawQuestion[] {
  if (startIdx < 0 || startIdx >= paragraphs.length) return []
  const questions: RawQuestion[] = []
  let currentQ: RawQuestion | null = null
  let collectingContent = false
  let contentBuffer: string[] = []
  let solutionBuffer: string[] = []

  const qPattern = /^C(?:âu|au)\s*(\d+)\s*[.:]\s*(.*)/i
  // "Đáp án: ..." HOẶC "Đáp số: ..." (công cụ Chuẩn hoá Word chèn dòng "Đáp số") — trước đây bỏ sót "Đáp số"
  const ansPattern = /^[*\s]*(?:Đ|D)(?:áp|ap)\s*(?:án|an|số|so)\s*[:.]?\s*(.+)/i
  const SECTION_RE = /PHẦN\s*\d|PHAN\s*\d/i
  const SOLUTION_RE = /^L(?:ời|oi)\s*gi(?:ải|ai)/i

  function attachImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.images.find((im) => im.id === img.id)) q.images.push(img)
    }
  }

  function attachSolutionImages(q: RawQuestion, rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !q.solutionImages.find((im) => im.id === img.id)) q.solutionImages.push(img)
    }
  }

  function flush() {
    if (!currentQ) return
    if (contentBuffer.length > 0) currentQ.text = contentBuffer.join(' ').trim()
    if (solutionBuffer.length > 0) currentQ.solution = solutionBuffer.join(' ').trim()
    if (!currentQ.correctAnswer) currentQ.type = 'writing'
    if (currentQ.text) questions.push(currentQ)
  }

  for (let i = startIdx; i < endIdx; i++) {
    const para = paragraphs[i]
    const text = para.text
    if (!text && para.imageRIds.length === 0) continue
    if (SECTION_RE.test(text)) continue

    const qM = text.match(qPattern)
    if (qM) {
      flush()
      currentQ = {
        number: parseInt(qM[1]), part: 3, type: 'short_answer',
        text: '', options: [], correctAnswer: null, solution: '', images: [], solutionImages: [],
      }
      collectingContent = true
      contentBuffer = qM[2].trim() ? [qM[2].trim()] : []
      solutionBuffer = []
      attachImages(currentQ, para.imageRIds)
      continue
    }
    if (!currentQ) continue
    const q = currentQ

    if (SOLUTION_RE.test(text)) {
      if (contentBuffer.length > 0) { q.text = contentBuffer.join(' ').trim(); contentBuffer = [] }
      collectingContent = false; solutionBuffer = inlineSolution(text)
      attachSolutionImages(q, para.imageRIds)
      continue
    }
    const ansM = text.match(ansPattern)
    if (ansM) {
      const v = cleanShortAnswerText(ansM[1])
      if (v) q.correctAnswer = v
      continue
    }

    if (collectingContent && text) {
      if (/^H(?:ình|inh)\s*\d+/i.test(text)) { attachImages(q, para.imageRIds); continue }
      contentBuffer.push(text)
    }
    if (!collectingContent && text && !/^C(?:âu|au)\s*\d+/.test(text)) {
      if (!/^H(?:ình|inh)\s*\d+/i.test(text) && !ansPattern.test(text)) solutionBuffer.push(text)
    }
    // Hình trong lời giải không được ghép vào đề bài (lộ lời giải cho học sinh đang thi)
    if (para.imageRIds.length > 0) (collectingContent ? attachImages : attachSolutionImages)(q, para.imageRIds)
  }
  flush()
  questions.sort((a, b) => a.number - b.number)
  return questions
}

// ============================================================
// PHẦN 4: TỰ LUẬN (đề 4 phần khối 10, 11)
// ============================================================
/** Đọc điểm từ "(1,0 điểm)", "(1 đ)", "(0.75điểm)"... — trả về undefined nếu không có. */
export function extractEssayPoints(text: string): number | undefined {
  const m = text.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(?:điểm|diem|đ)\s*\)/i)
  if (!m) return undefined
  const v = Number(m[1].replace(',', '.'))
  return Number.isFinite(v) && v > 0 && v <= 10 ? v : undefined
}

function parsePart4(paragraphs: ParagraphData[], startIdx: number, endIdx: number, images: ParsedImage[]): RawQuestion[] {
  if (startIdx < 0 || startIdx >= paragraphs.length) return []
  const questions: RawQuestion[] = []
  let currentQ: RawQuestion | null = null
  let inSolution = false
  let contentBuffer: string[] = []
  let solutionBuffer: string[] = []

  // "Câu 1.", "Câu 1:", "Câu 1 (1,0 điểm).", "Bài 2 (1 điểm)", "Câu 3" ...
  const qPattern = /^(?:C(?:âu|au)|B(?:ài|ai))\s*(\d+)\s*(\([^)]*\))?\s*[.:]?\s*(.*)$/i
  const SECTION_RE = /^\s*PH(?:Ầ|A)N\s*(?:\d|[IV]+)\b|^\s*IV\s*[.:)]\s*T(?:Ự|U)\s*LU(?:Ậ|A)N|^\s*T(?:Ự|U)\s*LU(?:Ậ|A)N\s*(?:[(:.]|$)/i
  const SOLUTION_RE = /^\s*(?:L(?:ời|oi)\s*gi(?:ải|ai)|H(?:ướng|uong)\s*d(?:ẫn|an)(?:\s*ch(?:ấm|am))?|(?:Đ|D)áp\s*(?:án|an)|B(?:ài|ai)\s*gi(?:ải|ai))\b\s*[.:]?/i

  function attach(target: ParsedImage[], rIds: string[]) {
    for (const rId of rIds) {
      const img = images.find((im) => im.rId === rId)
      if (img && !target.find((im) => im.id === img.id)) target.push(img)
    }
  }

  function flush() {
    if (!currentQ) return
    currentQ.text = contentBuffer.join('\n').trim()
    currentQ.solution = solutionBuffer.join('\n').trim()
    if (currentQ.text || currentQ.images.length > 0) questions.push(currentQ)
  }

  for (let i = startIdx; i < endIdx; i++) {
    const para = paragraphs[i]
    const text = para.text
    if (!text && para.imageRIds.length === 0) continue
    if (!currentQ && SECTION_RE.test(text)) continue
    if (currentQ && SECTION_RE.test(text) && !inSolution) continue

    const qM = text.match(qPattern)
    if (qM && currentQ && questions.concat(currentQ).some((x) => x.number === parseInt(qM[1]))) {
      // Số câu đã xuất hiện -> đây là phần "Hướng dẫn chấm" gom ở cuối đề (bảng Câu | Nội dung | Điểm):
      // ghép vào lời giải của đúng câu đó thay vì tạo câu trùng.
      flush()
      const target = questions.find((x) => x.number === parseInt(qM[1]))
      if (target) {
        questions.splice(questions.indexOf(target), 1)
        currentQ = target
        contentBuffer = target.text ? [target.text] : []
        solutionBuffer = target.solution ? [target.solution] : []
        inSolution = true
        const rest = `${qM[2] || ''} ${qM[3] || ''}`.trim()
        if (rest) solutionBuffer.push(rest)
        attach(target.solutionImages, para.imageRIds)
        continue
      }
    }
    if (qM) {
      flush()
      const head = `${qM[2] || ''} ${qM[3] || ''}`
      currentQ = {
        number: parseInt(qM[1]), part: 4, type: 'essay',
        text: '', options: [], correctAnswer: null, solution: '', images: [], solutionImages: [],
        points: extractEssayPoints(head),
      }
      inSolution = false
      // Bỏ "(1,0 điểm)" ở đầu nội dung — điểm đã đọc vào ô "Điểm câu này"
      const rest = (qM[3] || '').trim().replace(/^\(\s*\d+(?:[.,]\d+)?\s*(?:điểm|diem|đ)\s*\)\s*[.:]?\s*/i, '')
      contentBuffer = rest ? [rest] : []
      solutionBuffer = []
      attach(currentQ.images, para.imageRIds)
      continue
    }
    if (!currentQ) continue
    const q = currentQ

    if (!inSolution && SOLUTION_RE.test(text)) {
      inSolution = true
      const rest = text.replace(SOLUTION_RE, '').trim()
      if (rest) solutionBuffer.push(rest)
      attach(q.solutionImages, para.imageRIds)
      continue
    }

    if (inSolution) {
      if (text) solutionBuffer.push(text)
      attach(q.solutionImages, para.imageRIds)
    } else {
      if (text && !/^H(?:ình|inh)\s*\d+\s*$/i.test(text)) contentBuffer.push(text)
      attach(q.images, para.imageRIds)
    }
  }
  flush()
  questions.sort((a, b) => a.number - b.number)
  return questions
}

// ============================================================
// GHÉP ẢNH VÀO HTML (base64 inline, không bao giờ vỡ link)
// ============================================================
function imagesToHtml(images: ParsedImage[]): string {
  return images
    .map((img) => `<img src="data:${img.contentType};base64,${img.base64}" style="max-width:100%" />`)
    .join('')
}

/**
 * Phát hiện các dấu hiệu công thức/nội dung có khả năng bị lỗi sau khi tách
 * từ Word, để đánh dấu "cần rà lại" thay vì để lọt ra cho học sinh thấy:
 *  - Số lượng \left và \right không khớp nhau (dấu ngoặc lớn không đủ cặp) —
 *    thường do máy chủ chuyển đổi MathType tạo LaTeX chưa hoàn chỉnh.
 *  - Dấu nháy/ngoặc kép nằm sát ngay cạnh dấu $ — dấu hiệu công thức bị lẫn
 *    ký tự trích dẫn từ câu văn xung quanh trong lúc ghép nội dung.
 */
function detectMathIssues(html: string): boolean {
  if (!html) return false
  const leftCount = (html.match(/\\left/g) || []).length
  const rightCount = (html.match(/\\right/g) || []).length
  if (leftCount !== rightCount) return true
  // “$x^2<10$” trong cặp ngoặc kép đầy đủ là cách viết mệnh đề bình thường
  const unquoted = html.replace(/“([^“”]*)”/g, ' $1 ')
  if (/["'”“‘’]\s*\$|\$\s*["'”“‘’]/.test(unquoted)) return true
  return false
}

function rawToDraft(q: RawQuestion, index: number): DraftQuestionData {
  const contentHtml = escapeHtmlPreserveLaTeX(q.text) + imagesToHtml(q.images)
  const explanationHtml = escapeHtmlPreserveLaTeX(q.solution) + imagesToHtml(q.solutionImages)

  if (q.type === 'multiple_choice') {
    const options: MCQOption[] = ['A', 'B', 'C', 'D'].map((letter) => {
      const found = q.options.find((o) => o.letter === letter)
      return { key: letter, html: escapeHtmlPreserveLaTeX(found?.text || '') }
    })
    const hasMathIssue =
      detectMathIssues(contentHtml) || detectMathIssues(explanationHtml) || options.some((o) => detectMathIssues(o.html))
    return {
      key: `q_${index}`, order_index: index + 1, part: 'mcq',
      content_html: contentHtml, options,
      correct_answer: q.correctAnswer || 'A',
      explanation_html: explanationHtml, points: 0.25,
      needsReview: !q.correctAnswer || !!q.answerConflict || hasMathIssue,
    }
  }

  if (q.type === 'true_false') {
    const options: TrueFalseOption[] = ['a', 'b', 'c', 'd'].map((letter) => {
      const found = q.options.find((o) => o.letter === letter) as (RawOption & { isCorrect?: boolean }) | undefined
      return { key: letter, html: escapeHtmlPreserveLaTeX(found?.text || ''), correct: !!found?.isCorrect }
    })
    const hasMathIssue =
      detectMathIssues(contentHtml) || detectMathIssues(explanationHtml) || options.some((o) => detectMathIssues(o.html))
    return {
      key: `q_${index}`, order_index: index + 1, part: 'true_false',
      content_html: contentHtml, options,
      correct_answer: '',
      explanation_html: explanationHtml, points: 1,
      needsReview: (!options.some((o) => o.correct) && q.correctAnswer !== 'from_solution') || !!q.answerConflict || hasMathIssue,
    }
  }

  if (q.type === 'essay') {
    const hasMathIssue = detectMathIssues(contentHtml) || detectMathIssues(explanationHtml)
    return {
      key: `q_${index}`, order_index: index + 1, part: 'essay',
      content_html: contentHtml, options: [],
      correct_answer: '',
      explanation_html: explanationHtml, points: q.points ?? 1,
      // Thiếu hướng dẫn chấm hoặc không đọc được điểm -> GV nên rà lại (AI chấm dựa vào hướng dẫn chấm)
      needsReview: !q.solution.trim() || q.points === undefined || hasMathIssue,
    }
  }

  // short_answer / writing -> gộp chung short_answer, giáo viên rà lại nếu writing (tự luận)
  const hasMathIssue = detectMathIssues(contentHtml) || detectMathIssues(explanationHtml)
  return {
    key: `q_${index}`, order_index: index + 1, part: 'short_answer',
    content_html: contentHtml, options: [],
    correct_answer: q.correctAnswer || '',
    explanation_html: explanationHtml, points: 0.5,
    needsReview: !q.correctAnswer || hasMathIssue,
  }
}

// ============================================================
// HÀM CHÍNH — GỌI TỪ GIAO DIỆN SOẠN ĐỀ
// ============================================================
export interface ParseWordResult {
  questions: DraftQuestionData[]
  mathTypeDetected: boolean
  mathTypeServerConfigured: boolean
  mathTypeConvertedCount: number
  equationCount: number // số công thức Equation của Word
  equationFailed: number // số công thức Equation không chuyển được
}

/**
 * Đọc thô 1 file Word BẤT KỲ (không nhất thiết là đề thi đúng cấu trúc) —
 * trả về danh sách đoạn văn giữ nguyên công thức toán (LaTeX/MathType đã
 * chuyển đổi), dùng cho các công cụ xử lý file Word khác ngoài luồng tạo
 * đề (VD: mục "Chuẩn hóa Word").
 */
/**
 * Sửa công thức LaTeX bị thiếu/thừa cặp \\left ... \\right (do máy chủ chuyển
 * đổi MathType trả về chưa hoàn chỉnh) — nếu để nguyên, MathJax hiện dòng lỗi
 * vàng "Missing \\left or extra \\right" thay cho cả công thức. Ở đây bỏ hẳn
 * \\left/\\right (giữ lại dấu ngoặc) để công thức vẫn hiển thị được.
 */
function repairLeftRight(text: string): string {
  return text.replace(/\$([^$]+)\$/g, (whole, inner: string) => {
    const l = (inner.match(/\\left/g) || []).length
    const r = (inner.match(/\\right/g) || []).length
    if (l === r) return whole
    const fixed = inner
      .replace(/\\left\s*\./g, '')
      .replace(/\\right\s*\./g, '')
      .replace(/\\left/g, '')
      .replace(/\\right/g, '')
    return `$${fixed}$`
  })
}

/**
 * Đọc thô 1 file Word BẤT KỲ (không nhất thiết là đề thi đúng cấu trúc) —
 * trả về danh sách đoạn văn giữ nguyên công thức toán (LaTeX/MathType đã
 * chuyển đổi), dùng cho các công cụ xử lý file Word khác ngoài luồng tạo
 * đề (VD: mục "Hỗ trợ Word").
 *
 *  - Bảng (<w:tbl>) được dựng lại thành bảng HTML thật (mỗi ô 1 ô) thay vì
 *    bị dàn phẳng thành từng dòng chữ rời rạc như trước.
 *  - Chữ được gạch chân trong file gốc được bọc <u>...</u> đúng chỗ.
 */
export async function parseGenericWordParagraphs(
  file: File,
): Promise<{ text: string; hasUnderline: boolean }[]> {
  const arrayBuffer = await file.arrayBuffer()
  const zip = await JSZip.loadAsync(arrayBuffer)

  const oleItems = await extractOleItems(zip)
  let oleLatexMap = new Map<string, string>()
  if (oleItems.length > 0 && MATHTYPE_SERVER_URL) {
    oleLatexMap = await convertOleToLatex(oleItems, MATHTYPE_SERVER_URL)
  }

  const { images } = await extractImages(zip)
  const imageByRid = new Map(images.filter((img) => img.rId).map((img) => [img.rId, img]))

  const rawXml = await zip.file('word/document.xml')?.async('string')
  if (!rawXml) throw new Error('Không tìm thấy document.xml — file Word có thể bị hỏng.')
  const documentXml = replaceOmmlWithLatex(rawXml).xml

  const paragraphHtml = (p: ParagraphData): string => {
    const imgs = p.imageRIds.map((rid) => imageByRid.get(rid)).filter((x): x is ParsedImage => !!x)
    const imgHtml = imgs.length > 0 ? imagesToHtml(imgs) : ''
    return repairLeftRight((p.text + ' ' + imgHtml).trim())
  }

  const tableToHtml = (tblXml: string): string => {
    const rows = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || []
    const trs = rows.map((tr) => {
      const cells = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || []
      const tds = cells.map((tc) => {
        const inner = extractParagraphsRaw(tc, oleLatexMap, true).map(paragraphHtml).join('<br/>')
        return `<td style="border:1px solid currentColor;padding:2px 8px;text-align:center;vertical-align:middle">${inner || '&nbsp;'}</td>`
      })
      return `<tr>${tds.join('')}</tr>`
    })
    return `<table style="border-collapse:collapse;margin:6px 0">${trs.join('')}</table>`
  }

  const out: { text: string; hasUnderline: boolean }[] = []
  const blockRe = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g
  let bm: RegExpExecArray | null
  while ((bm = blockRe.exec(documentXml)) !== null) {
    const block = bm[0]
    if (block.startsWith('<w:tbl>')) {
      out.push({ text: tableToHtml(block), hasUnderline: false })
      continue
    }
    for (const p of extractParagraphsRaw(block, oleLatexMap, true)) {
      out.push({ text: paragraphHtml(p), hasUnderline: p.hasUnderline })
    }
  }
  return out
}

// Bảng dùng để dàn trang (phương án A B C D, đáp án, hướng dẫn chấm...) -> vẫn đọc từng dòng như cũ
const LAYOUT_CELL_RE =
  /^\s*(?:[A-D]\s*[.)]|[a-d]\s*\)|C(?:âu|au)(?:\s*\d|\s*$)|B(?:ài|ai)\s*\d|PH(?:Ầ|A)N\s|L(?:ời|oi)\s*gi(?:ải|ai)|H(?:ướng|uong)\s*d(?:ẫn|an)|(?:Đ|D)(?:áp|ap)\s*(?:án|an|số|so)|Ch(?:ọn|on)\s*[A-D]\b|N(?:ội|oi)\s*dung)/i

/**
 * Bảng số liệu trong đề (bảng tần số, bảng phân bố...): giữ thành bảng HTML thật. Trước đây các ô bị dồn
 * thành một dòng chữ nên học sinh không đọc được. Trong lúc tách câu, bảng được thay bằng nhãn [[BANG_n]].
 */
function extractDataTables(documentXml: string, oleLatexMap: Map<string, string>): { xml: string; tables: string[] } {
  const tables: string[] = []
  const xml = documentXml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (tbl) => {
    if (tbl.indexOf('<w:tbl>', 1) !== -1) return tbl // bảng lồng nhau
    if (/<w:(?:drawing|pict)\b/.test(tbl.replace(/<w:object\b[\s\S]*?<\/w:object>/g, ''))) return tbl // bảng chứa hình
    const rows = (tbl.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || []).map((tr) =>
      (tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || []).map((tc) => ({
        span: Number(tc.match(/<w:gridSpan\b[^>]*w:val="(\d+)"/)?.[1] || 1),
        lines: extractParagraphsRaw(tc, oleLatexMap).map((p) => p.text),
      })),
    )
    const cells = rows.flat()
    if (cells.length < 2 || !cells.some((c) => c.lines.length > 0)) return tbl
    if (cells.some((c) => c.lines.some((t) => LAYOUT_CELL_RE.test(t)))) return tbl
    const td = (c: (typeof cells)[number]) =>
      `<td${c.span > 1 ? ` colspan="${c.span}"` : ''} style="border:1px solid currentColor;padding:4px 8px;text-align:center">` +
      `${c.lines.map(escapeHtmlPreserveLaTeX).join('<br/>') || '&nbsp;'}</td>`
    tables.push(
      `<table style="border-collapse:collapse;margin:6px 0">${rows.map((r) => `<tr>${r.map(td).join('')}</tr>`).join('')}</table>`,
    )
    return `<w:p><w:r><w:t>[[BANG_${tables.length - 1}]]</w:t></w:r></w:p>`
  })
  return { xml, tables }
}

export async function parseWordExam(file: File): Promise<ParseWordResult> {
  const arrayBuffer = await file.arrayBuffer()
  const zip = await JSZip.loadAsync(arrayBuffer)

  const { images } = await extractImages(zip)
  const oleItems = await extractOleItems(zip)
  const mathTypeDetected = oleItems.length > 0
  const mathTypeServerConfigured = !!MATHTYPE_SERVER_URL

  let oleLatexMap = new Map<string, string>()
  if (mathTypeDetected && mathTypeServerConfigured) {
    oleLatexMap = await convertOleToLatex(oleItems, MATHTYPE_SERVER_URL)
  }

  const rawXml = await zip.file('word/document.xml')?.async('string')
  if (!rawXml) throw new Error('Không tìm thấy document.xml — file Word có thể bị hỏng.')
  const { xml: documentXml, total: equationCount, failed: equationFailed } = replaceOmmlWithLatex(rawXml)

  const { xml: bodyXml, tables } = extractDataTables(documentXml, oleLatexMap)
  const paragraphs = extractParagraphsRaw(bodyXml, oleLatexMap)
  const sec = detectSections(paragraphs)

  const part1 = parsePart1(paragraphs, sec.part1.start, sec.part1.end, images)
  const part2 = parsePart2(paragraphs, sec.part2.start, sec.part2.end, images)
  const part3 = parsePart3(paragraphs, sec.part3.start, sec.part3.end, images)
  const part4 = parsePart4(paragraphs, sec.part4.start, sec.part4.end, images)

  const all = [...part1, ...part2, ...part3, ...part4]
  await shrinkLargeImages(new Set(all.flatMap((q) => [...q.images, ...q.solutionImages])))
  const withTables = (html: string) => html.replace(/\[\[BANG_(\d+)\]\]/g, (_, n: string) => tables[Number(n)] ?? '')
  const questions = all.map((q, i) => {
    const d = rawToDraft(q, i)
    return {
      ...d,
      content_html: withTables(d.content_html),
      explanation_html: withTables(d.explanation_html),
      options: d.options.map((o) => ({ ...o, html: withTables(o.html) })) as DraftQuestionData['options'],
    }
  })

  return {
    questions,
    mathTypeDetected,
    mathTypeServerConfigured,
    mathTypeConvertedCount: oleLatexMap.size,
    equationCount,
    equationFailed,
  }
}
