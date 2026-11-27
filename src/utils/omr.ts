/**
 * CHẤM PHIẾU TRẢ LỜI GIẤY (viết tay) BẰNG ẢNH CHỤP / SCAN / CAMERA
 *
 * Luồng: ảnh phiếu -> /api/omr (AI đọc chữ viết tay, trả JSON thô) -> chuẩn hoá ở đây
 * -> giáo viên rà các ô bị đánh dấu -> chấm điểm -> lưu bảng paper_sheets.
 *
 * Phần 2 chấp nhận cả hai cách ghi: "Đ"/"S" và "Đúng"/"Sai" (kể cả viết không dấu,
 * chữ Đ bị đọc thành D/Ð, chữ S bị đọc thành số 5).
 */
import { supabase } from '../lib/supabaseClient'
import { isShortNumeric, mcqEqual, roundScore, shortAnswerEqual, shortAnswerValue, tfScore } from './scoring'
import { Gray, OmrError, SheetTemplate, applyH, readBubbles, rgbaToGray, warpRegion, BubbleRead } from './bubbleOmr'
import { classLayout, schoolTemplate } from './sheetTemplates'

// ---------------- KIỂU DỮ LIỆU ----------------

/** Cấu trúc đề + thang điểm của một đợt chấm */
export interface PaperConfig {
  n1: number // số câu Phần 1 (trắc nghiệm 4 phương án)
  n2: number // số câu Phần 2 (đúng/sai, mỗi câu 4 ý)
  n3: number // số câu Phần 3 (trả lời ngắn)
  p1: number // điểm mỗi câu Phần 1
  p2: number // điểm tối đa mỗi câu Phần 2
  p3: number // điểm mỗi câu Phần 3
  tfMethod: 'ministry_partial' | 'equal_split'
  /**
   * Loại phiếu: 'school' = phiếu tô ô in sẵn của trường (có phách),
   * 'class' = phiếu tô ô do web tạo (đúng số câu), không có = phiếu viết tay kiểu cũ.
   */
  sheet?: SheetKind
  /** Nhận diện bài làm: 'phach' = mã phách + số phách (bài đã cắt phách), 'name' = họ tên viết tay */
  identity?: 'phach' | 'name'
  /** Khổ phiếu lớp (A5 = 2 phiếu/tờ A4); tự chọn khi tạo đợt */
  paper?: 'A4' | 'A5'
}

export type SheetKind = 'school' | 'class'

export const DEFAULT_CONFIG: PaperConfig = {
  n1: 12,
  n2: 4,
  n3: 6,
  p1: 0.25,
  p2: 1,
  p3: 0.5,
  tfMethod: 'ministry_partial',
  sheet: 'class',
  identity: 'name',
}

/** Bộ đáp án / bài làm đã chuẩn hoá. null = ô trống hoặc không đọc được */
export interface PaperAnswers {
  p1: (string | null)[] // 'A' | 'B' | 'C' | 'D'
  p2: (boolean | null)[][] // [câu][ý a..d], true = Đúng
  p3: (string | null)[]
}

/** Mã ô dùng để đánh dấu: "1.9" (Phần 1 câu 9), "2.3b" (Phần 2 câu 3 ý b), "3.5" */
export type CellId = string

export interface ReadResult {
  name: string // họ tên đọc được
  classLabel: string // lớp đọc được
  maDe: string // mã đề đọc được
  answers: PaperAnswers
  flags: Record<CellId, string> // ô cần giáo viên kiểm tra -> lý do
  note: string // ghi chú chung của AI
  model: string
  maPhach?: string
  soPhach?: string
  stt?: string
  /** Ảnh phiếu đã nắn thẳng, vẽ sẵn ô máy đọc được (để giáo viên đối chiếu) */
  overlay?: string
}

export interface PartScores {
  p1: number
  p2: number
  p3: number
  total: number
  max: number
  correct: Record<CellId, boolean> // đúng/sai từng ô (Phần 2 theo từng ý)
}

export const TF_KEYS = ['a', 'b', 'c', 'd'] as const

// ---------------- CHUẨN HOÁ CHỮ VIẾT TAY ----------------

/** Bỏ dấu tiếng Việt, đ -> d, viết thường, bỏ khoảng trắng thừa */
export function stripVN(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐÐð]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Phần 1: chỉ nhận A, B, C, D.
 * Trả về { value, warn } — warn khác rỗng khi giá trị không hợp lệ.
 */
export function normalizeMcq(raw: unknown): { value: string | null; warn: string } {
  const s0 = String(raw ?? '').trim()
  if (!s0) return { value: null, warn: '' }
  const s = s0.replace(/[đĐÐ]/g, 'D').replace(/[\s.)(:]/g, '').toUpperCase()
  if (/^[ABCD]$/.test(s)) return { value: s, warn: '' }
  return { value: null, warn: `Đọc được "${s0}" — không phải A/B/C/D` }
}

/**
 * Phần 2: nhận "Đ", "S", "Đúng", "Sai" (có/không dấu, hoa/thường).
 * Chữ Đ viết tay hay bị đọc thành "D"/"Ð"; chữ S hay bị đọc thành số "5" — vì Phần 2
 * chỉ có hai khả năng nên quy đổi được, nhưng vẫn đánh dấu để giáo viên liếc lại.
 */
export function normalizeTF(raw: unknown): { value: boolean | null; warn: string } {
  const s0 = String(raw ?? '').trim()
  if (!s0) return { value: null, warn: '' }
  const s = stripVN(s0).replace(/[\s.)(:]/g, '')
  // "D" có thể là chữ Đ bị đọc thiếu gạch ngang — Phần 2 chỉ có Đ/S nên vẫn là Đúng
  if (s === 'd' || s === 'dung') return { value: true, warn: '' }
  if (s === 's' || s === 'sai') return { value: false, warn: '' }
  if (s === '5') return { value: false, warn: `Đọc được "5", hiểu là S (Sai)` }
  if (s === 'true' || s === 't') return { value: true, warn: `Đọc được "${s0}", hiểu là Đúng` }
  if (s === 'false' || s === 'f') return { value: false, warn: `Đọc được "${s0}", hiểu là Sai` }
  return { value: null, warn: `Đọc được "${s0}" — không phải Đ/S` }
}

/** Phần 3: giữ nguyên chuỗi học sinh viết, chỉ chuẩn hoá dấu trừ và khoảng trắng */
export function normalizeShort(raw: unknown): { value: string | null; warn: string } {
  const s0 = String(raw ?? '').trim()
  if (!s0) return { value: null, warn: '' }
  const s = s0.replace(/[\u2212\u2012\u2013\u2014\u2010\u2011]/g, '-').replace(/\s+/g, '')
  // Kí tự hợp lệ của phiếu trả lời ngắn: chữ số, dấu trừ, dấu phẩy/chấm (",5" "-,5" "2," vẫn là số)
  if (isShortNumeric(s)) return { value: s, warn: '' }
  const v = shortValue(s)
  if (v !== null && s.includes('/'))
    return { value: s, warn: `Học sinh ghi phân số ${s} = ${fmtNum(v)} — máy chấm theo giá trị` }
  return { value: s, warn: `Đọc được "${s0}" — không phải một số` }
}

/** Giá trị số của đáp số: "3,25", "-1.5", "13/4", "-7/2" -> number; không phải số -> null */
export function shortValue(raw: string): number | null {
  return shortAnswerValue(raw)
}

function fmtNum(v: number): string {
  return String(Math.round(v * 1e6) / 1e6).replace('.', ',')
}

/**
 * So đáp số Phần III phiếu giấy — DÙNG CHUNG hàm shortAnswerEqual với thi trực tuyến
 * (đã gồm: dấu phẩy = dấu chấm, bỏ số 0 vô nghĩa, dấu trừ Unicode, phân số theo giá trị).
 */
export function paperShortEqual(ans: string, key: string): boolean {
  return shortAnswerEqual(ans, key)
}

/** Mã đề "0101", " 101 ", "Mã 101" -> "101" (so khớp mã đề không phụ thuộc số 0 đứng đầu / chữ thừa) */
export function normMaDe(s?: string | null): string {
  const t = (s || '').replace(/\s+/g, '').toUpperCase()
  const digits = t.replace(/\D+/g, '')
  if (digits && /^\D*\d+\D*$/.test(t)) return String(Number(digits))
  return t
}

// ---------------- CHUYỂN KẾT QUẢ AI -> DỮ LIỆU CHUẨN ----------------

export function emptyAnswers(cfg: PaperConfig): PaperAnswers {
  return {
    p1: Array.from({ length: cfg.n1 }, () => null),
    p2: Array.from({ length: cfg.n2 }, () => [null, null, null, null]),
    p3: Array.from({ length: cfg.n3 }, () => null),
  }
}

function asArray(x: unknown): unknown[] {
  return Array.isArray(x) ? x : []
}

/**
 * Chuyển JSON thô AI trả về thành PaperAnswers + danh sách ô cần kiểm tra.
 * Mọi sai lệch số câu / giá trị lạ đều được đánh dấu, không tự đoán.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseAiRead(raw: any, cfg: PaperConfig, model = ''): ReadResult {
  const answers = emptyAnswers(cfg)
  const flags: Record<CellId, string> = {}

  const r1 = asArray(raw?.p1)
  if (r1.length && r1.length !== cfg.n1) flags['1.*'] = `AI đọc được ${r1.length} câu Phần 1, đợt chấm khai báo ${cfg.n1} câu`
  for (let i = 0; i < cfg.n1; i++) {
    const { value, warn } = normalizeMcq(r1[i])
    answers.p1[i] = value
    if (warn) flags[`1.${i + 1}`] = warn
  }

  const r2 = asArray(raw?.p2)
  if (r2.length && r2.length !== cfg.n2) flags['2.*'] = `AI đọc được ${r2.length} câu Phần 2, đợt chấm khai báo ${cfg.n2} câu`
  for (let i = 0; i < cfg.n2; i++) {
    const col = asArray(r2[i])
    for (let j = 0; j < 4; j++) {
      const { value, warn } = normalizeTF(col[j])
      answers.p2[i][j] = value
      if (warn) flags[`2.${i + 1}${TF_KEYS[j]}`] = warn
    }
  }

  const r3 = asArray(raw?.p3)
  if (r3.length && r3.length !== cfg.n3) flags['3.*'] = `AI đọc được ${r3.length} câu Phần 3, đợt chấm khai báo ${cfg.n3} câu`
  for (let i = 0; i < cfg.n3; i++) {
    const { value, warn } = normalizeShort(r3[i])
    answers.p3[i] = value
    if (warn) flags[`3.${i + 1}`] = warn
  }

  // Ô AI tự khai là không chắc chắn (chữ mờ, gạch xoá, viết lệch ô...)
  for (const u of asArray(raw?.uncertain)) {
    const id = normalizeCellId(String(u))
    if (id && !flags[id]) flags[id] = 'AI không chắc (chữ mờ / gạch xoá / lệch ô)'
  }

  return {
    name: String(raw?.ho_ten ?? '').trim(),
    classLabel: String(raw?.lop ?? '').trim(),
    maDe: String(raw?.ma_de ?? '').trim(),
    answers,
    flags,
    note: String(raw?.ghi_chu ?? '').trim(),
    model,
  }
}

/** Chấp nhận "P1.9", "1.9", "P2.3b", "2.3B", "P3-5"... -> "1.9" / "2.3b" / "3.5" */
export function normalizeCellId(s: string): CellId | null {
  const m = s
    .trim()
    .toLowerCase()
    .match(/^p?\s*([123])\s*[.\-_ ]\s*(\d+)\s*([abcd])?$/)
  if (!m) return null
  return `${m[1]}.${Number(m[2])}${m[1] === '2' && m[3] ? m[3] : ''}`
}

/**
 * Đối chiếu 2 lần đọc (2 model khác nhau). Ô nào khác nhau -> đánh dấu,
 * giữ giá trị của lần đọc thứ nhất để giáo viên quyết định.
 */
export function crossCheck(a: ReadResult, b: ReadResult, cfg: PaperConfig): ReadResult {
  const flags = { ...a.flags }
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'trống' : v === true ? 'Đ' : v === false ? 'S' : String(v))
  for (let i = 0; i < cfg.n1; i++)
    if (a.answers.p1[i] !== b.answers.p1[i])
      flags[`1.${i + 1}`] = `2 lần đọc khác nhau: ${show(a.answers.p1[i])} / ${show(b.answers.p1[i])}`
  for (let i = 0; i < cfg.n2; i++)
    for (let j = 0; j < 4; j++)
      if (a.answers.p2[i][j] !== b.answers.p2[i][j])
        flags[`2.${i + 1}${TF_KEYS[j]}`] = `2 lần đọc khác nhau: ${show(a.answers.p2[i][j])} / ${show(b.answers.p2[i][j])}`
  for (let i = 0; i < cfg.n3; i++) {
    const x = a.answers.p3[i]
    const y = b.answers.p3[i]
    const same = (!x && !y) || (!!x && !!y && (x === y || paperShortEqual(x, y)))
    if (!same) flags[`3.${i + 1}`] = `2 lần đọc khác nhau: ${show(x)} / ${show(y)}`
  }
  const norm = (x?: string) => (x || '').replace(/\s+/g, '').toUpperCase()
  if (norm(a.maDe) !== norm(b.maDe)) flags['made'] = `Mã đề đọc 2 lần khác nhau: ${a.maDe || 'trống'} / ${b.maDe || 'trống'}`
  if (norm(a.maPhach) !== norm(b.maPhach) || normSoPhach(a.soPhach) !== normSoPhach(b.soPhach))
    flags['phach'] = `Phách đọc 2 lần khác nhau: ${a.maPhach || '?'}-${a.soPhach || '?'} / ${b.maPhach || '?'}-${b.soPhach || '?'}`
  if (a.name && b.name && stripVN(a.name) !== stripVN(b.name)) flags['name'] = flags['name'] || `Họ tên đọc 2 lần khác nhau: ${a.name} / ${b.name}`
  return { ...a, flags }
}

// ---------------- KIỂM TRA ĐÁP ÁN ----------------

/** Liệt kê các ô còn trống trong bộ đáp án (đáp án phải đủ 100% mới cho lưu) */
export function missingKeyCells(key: PaperAnswers, cfg: PaperConfig): CellId[] {
  const miss: CellId[] = []
  for (let i = 0; i < cfg.n1; i++) if (!key.p1[i]) miss.push(`1.${i + 1}`)
  for (let i = 0; i < cfg.n2; i++)
    for (let j = 0; j < 4; j++) if (typeof key.p2[i]?.[j] !== 'boolean') miss.push(`2.${i + 1}${TF_KEYS[j]}`)
  for (let i = 0; i < cfg.n3; i++) if (!key.p3[i]) miss.push(`3.${i + 1}`)
  return miss
}

/** Đáp án Phần 3 phải là số thì mới so khớp được theo giá trị */
export function invalidShortKeys(key: PaperAnswers): CellId[] {
  return key.p3
    .map((v, i) => (v && !isShortNumeric(v) ? `3.${i + 1}` : ''))
    .filter(Boolean)
}

/** Ép dữ liệu đọc từ CSDL về đúng kích thước cấu hình (phòng khi đổi cấu hình sau) */
export function fitAnswers(a: Partial<PaperAnswers> | null | undefined, cfg: PaperConfig): PaperAnswers {
  const out = emptyAnswers(cfg)
  for (let i = 0; i < cfg.n1; i++) out.p1[i] = a?.p1?.[i] ?? null
  for (let i = 0; i < cfg.n2; i++)
    for (let j = 0; j < 4; j++) {
      const v = a?.p2?.[i]?.[j]
      out.p2[i][j] = typeof v === 'boolean' ? v : null
    }
  for (let i = 0; i < cfg.n3; i++) out.p3[i] = a?.p3?.[i] ?? null
  return out
}

// ---------------- CHẤM ĐIỂM ----------------

// Dùng CHUNG quy tắc với thi trực tuyến (src/utils/scoring.ts): mcqEqual, tfScore, shortAnswerEqual, roundScore.

export function scorePaper(ans: PaperAnswers, key: PaperAnswers, cfg: PaperConfig): PartScores {
  const correct: Record<CellId, boolean> = {}
  let s1 = 0
  for (let i = 0; i < cfg.n1; i++) {
    const ok = mcqEqual(ans.p1[i], key.p1[i])
    correct[`1.${i + 1}`] = ok
    if (ok) s1 += cfg.p1
  }

  let s2 = 0
  for (let i = 0; i < cfg.n2; i++) {
    let k = 0
    for (let j = 0; j < 4; j++) {
      const a = ans.p2[i]?.[j]
      const ok = typeof a === 'boolean' && typeof key.p2[i]?.[j] === 'boolean' && a === key.p2[i][j]
      correct[`2.${i + 1}${TF_KEYS[j]}`] = ok
      if (ok) k++
    }
    s2 += tfScore(k, 4, cfg.p2, cfg.tfMethod)
  }

  let s3 = 0
  for (let i = 0; i < cfg.n3; i++) {
    const ok = !!ans.p3[i] && paperShortEqual(ans.p3[i] || '', key.p3[i] || '')
    correct[`3.${i + 1}`] = ok
    if (ok) s3 += cfg.p3
  }

  const max = cfg.n1 * cfg.p1 + cfg.n2 * cfg.p2 + cfg.n3 * cfg.p3
  return {
    p1: roundScore(s1),
    p2: roundScore(s2),
    p3: roundScore(s3),
    total: roundScore(s1 + s2 + s3),
    max: roundScore(max),
    correct,
  }
}

// ---------------- KHỚP TÊN HỌC SINH ----------------

export interface StudentLite {
  id: string
  full_name: string
  student_code?: string
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}

/** Độ giống 0..1 giữa hai họ tên (bỏ dấu; ưu tiên khớp tên riêng = từ cuối) */
export function nameSimilarity(a: string, b: string): number {
  const x = stripVN(a)
  const y = stripVN(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const full = 1 - levenshtein(x, y) / Math.max(x.length, y.length)
  const lx = x.split(' ').pop() || ''
  const ly = y.split(' ').pop() || ''
  // Tên riêng khác hẳn -> phạt mạnh (tránh nhầm "Nguyễn Văn An" với "Nguyễn Văn Anh")
  const lastOk = lx === ly
  return lastOk ? full : full * 0.6
}

export interface NameMatch {
  student: StudentLite | null
  score: number
  sure: boolean // true = đủ chắc chắn để tự gán
  candidates: StudentLite[] // sắp xếp giảm dần độ giống
}

export function matchStudent(readName: string, roster: StudentLite[]): NameMatch {
  if (!readName.trim() || !roster.length) return { student: null, score: 0, sure: false, candidates: roster }
  // Học sinh có thể ghi mã HS thay cho tên
  const byCode = roster.find((s) => s.student_code && stripVN(s.student_code) === stripVN(readName))
  if (byCode) return { student: byCode, score: 1, sure: true, candidates: [byCode] }

  const ranked = roster
    .map((s) => ({ s, v: nameSimilarity(readName, s.full_name) }))
    .sort((p, q) => q.v - p.v)
  const best = ranked[0]
  const second = ranked[1]
  // Chắc chắn khi: giống >= 0.85 và hơn hẳn người thứ hai (tránh 2 HS trùng/ gần trùng tên)
  const sure = best.v >= 0.85 && (!second || best.v - second.v >= 0.1)
  return {
    student: best.v >= 0.5 ? best.s : null,
    score: best.v,
    sure,
    candidates: ranked.map((r) => r.s),
  }
}

// ---------------- ẢNH: NÉN, PDF SCAN ----------------

/** Vẽ nguồn ảnh lên canvas, cạnh dài tối đa maxSide, trả về dataURL JPEG */
export function canvasToJpeg(src: CanvasImageSource, w: number, h: number, maxSide = 2000, quality = 0.85): string {
  const scale = Math.min(1, maxSide / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.round(w * scale)
  c.height = Math.round(h * scale)
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(src, 0, 0, c.width, c.height)
  let url = c.toDataURL('image/jpeg', quality)
  if (url.length > 3_400_000) url = c.toDataURL('image/jpeg', 0.65)
  return url
}

export async function imageFileToJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () =>
        reject(new Error(`Không mở được ảnh "${file.name}" (ảnh HEIC của iPhone?). Hãy chụp bằng nút Camera hoặc đổi sang JPG.`))
      el.src = url
    })
    if (!img.naturalWidth) throw new Error(`Ảnh "${file.name}" bị lỗi.`)
    return canvasToJpeg(img, img.naturalWidth, img.naturalHeight)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** File PDF từ máy scan: mỗi trang = một phiếu */
export async function pdfFileToJpegs(file: File): Promise<string[]> {
  const pdfjsLib = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const doc = await task.promise
  const out: string[] = []
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(3, 2000 / Math.max(base.width, base.height))
      const vp = page.getViewport({ scale })
      const c = document.createElement('canvas')
      c.width = Math.round(vp.width)
      c.height = Math.round(vp.height)
      const ctx = c.getContext('2d')
      if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, c.width, c.height)
      await page.render({ canvasContext: ctx, viewport: vp }).promise
      out.push(c.toDataURL('image/jpeg', 0.85))
    }
  } finally {
    await task.destroy()
  }
  return out
}

/** Chuyển danh sách file (ảnh / PDF scan) thành danh sách ảnh JPEG, giữ đúng thứ tự */
export async function filesToImages(files: File[]): Promise<{ name: string; dataUrl: string }[]> {
  const out: { name: string; dataUrl: string }[] = []
  for (const f of files) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      const pages = await pdfFileToJpegs(f)
      pages.forEach((p, i) => out.push({ name: pages.length > 1 ? `${f.name} – trang ${i + 1}` : f.name, dataUrl: p }))
    } else {
      out.push({ name: f.name, dataUrl: await imageFileToJpeg(f) })
    }
  }
  return out
}

// ---------------- GỌI AI ----------------

async function authToken(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Phiên đăng nhập giáo viên đã hết hạn. Hãy đăng nhập lại.')
  return token
}

async function callOmr(dataUrl: string, cfg: PaperConfig, mode: 'key' | 'sheet', modelOffset: number) {
  const token = await authToken()
  const res = await fetch('/api/omr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      image: dataUrl.replace(/^data:image\/\w+;base64,/, ''),
      mode,
      n1: cfg.n1,
      n2: cfg.n2,
      n3: cfg.n3,
      modelOffset,
    }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error || `Máy chủ AI báo lỗi (${res.status}).`)
  return { data: json?.data, model: String(json?.model || '') }
}

/**
 * Đọc một phiếu. doubleCheck = true: đọc song song bằng 2 model khác nhau rồi đối chiếu;
 * nếu lần đọc thứ hai lỗi (hết lượt...) thì vẫn dùng kết quả lần một.
 */
export async function readSheet(
  dataUrl: string,
  cfg: PaperConfig,
  mode: 'key' | 'sheet',
  doubleCheck: boolean,
): Promise<ReadResult & { checked: boolean }> {
  if (!doubleCheck) {
    const a = await callOmr(dataUrl, cfg, mode, 0)
    return { ...parseAiRead(a.data, cfg, a.model), checked: false }
  }
  const [ra, rb] = await Promise.allSettled([callOmr(dataUrl, cfg, mode, 0), callOmr(dataUrl, cfg, mode, 1)])
  if (ra.status === 'rejected' && rb.status === 'rejected') throw ra.reason
  if (ra.status === 'rejected' || rb.status === 'rejected') {
    const ok = (ra.status === 'fulfilled' ? ra.value : (rb as PromiseFulfilledResult<{ data: unknown; model: string }>).value)
    return { ...parseAiRead(ok.data, cfg, ok.model), checked: false }
  }
  const a = parseAiRead(ra.value.data, cfg, ra.value.model)
  const b = parseAiRead(rb.value.data, cfg, rb.value.model)
  // Hai lần đọc trùng model (chỉ cấu hình 1 model) thì đối chiếu không có ý nghĩa
  const checked = ra.value.model !== rb.value.model
  return { ...crossCheck(a, b, cfg), model: checked ? `${a.model} + ${b.model}` : a.model, checked }
}

// ---------------- HIỂN THỊ ----------------

export function tfLabel(v: boolean | null | undefined): string {
  return v === true ? 'Đ' : v === false ? 'S' : ''
}

/** Chuỗi đáp án gọn để xem nhanh / xuất Excel: "ADDCABCDBBDA | ĐĐĐS ĐĐSS ... | 0;4;-1" */
export function answersToText(a: PaperAnswers): string {
  const p1 = a.p1.map((x) => x || '_').join('')
  const p2 = a.p2.map((q) => q.map((x) => tfLabel(x) || '_').join('')).join(' ')
  const p3 = a.p3.map((x) => x || '_').join('; ')
  return `${p1} | ${p2} | ${p3}`
}

// ======================================================================
// PHIẾU TÔ Ô (phiếu trường / phiếu lớp do web tạo)
//   Phần I, II: đọc ô tô bằng xử lý ảnh (bubbleOmr.ts) — không dùng AI.
//   Đầu phiếu + Phần III (viết tay): cắt vùng chữ, nắn thẳng, gửi AI đọc.
// ======================================================================

export function isBubbleSheet(cfg: PaperConfig): boolean {
  return cfg.sheet === 'school' || cfg.sheet === 'class'
}

export function templateFor(cfg: PaperConfig): SheetTemplate {
  if (cfg.sheet === 'school') return schoolTemplate()
  return classLayout({ n1: cfg.n1, n2: cfg.n2, n3: cfg.n3 }, cfg.paper).template
}

/** "01" = "1"; mã phách viết hoa, bỏ khoảng trắng — dùng để so khớp phách */
export function normSoPhach(s?: string | null): string {
  const t = (s || '').replace(/\s+/g, '').toUpperCase()
  return /^\d+$/.test(t) ? String(Number(t)) : t
}
export function normMaPhach(s?: string | null): string {
  return (s || '').replace(/\s+/g, '').toUpperCase()
}

async function loadRgba(dataUrl: string): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Không mở được ảnh phiếu.'))
    el.src = dataUrl
  })
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.')
  ctx.drawImage(img, 0, 0)
  return { rgba: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height }
}

function grayToCanvas(g: Gray): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = g.w
  c.height = g.h
  const ctx = c.getContext('2d')!
  const im = ctx.createImageData(g.w, g.h)
  for (let i = 0; i < g.w * g.h; i++) {
    const v = g.d[i]
    im.data[i * 4] = v
    im.data[i * 4 + 1] = v
    im.data[i * 4 + 2] = v
    im.data[i * 4 + 3] = 255
  }
  ctx.putImageData(im, 0, 0)
  return c
}

/** Số điểm ảnh gốc ứng với 1 đơn vị mẫu (ước lượng theo cạnh trên) */
function pxPerUnit(H: number[], t: SheetTemplate): number {
  const [a, b] = t.corners
  const p = applyH(H, a),
    q = applyH(H, b)
  return Math.hypot(q.x - p.x, q.y - p.y) / Math.hypot(b.x - a.x, b.y - a.y)
}

/** Ghép vùng đầu phiếu + Phần III (đã nắn thẳng) thành 1 ảnh JPEG gửi AI */
function handwritingImage(g: Gray, br: BubbleRead, t: SheetTemplate): string {
  const ppu = pxPerUnit(br.H, t)
  const parts = t.crops.map((r) => {
    const scale = Math.min(1500 / r.w, ppu * 1.3)
    return grayToCanvas(warpRegion(g, br.H, r, scale))
  })
  const W = Math.max(...parts.map((p) => p.width))
  const gap = 16
  const c = document.createElement('canvas')
  c.width = W
  c.height = parts.reduce((s, p) => s + p.height, 0) + gap * (parts.length - 1)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  let y = 0
  for (const p of parts) {
    ctx.drawImage(p, 0, y)
    y += p.height + gap
    ctx.fillStyle = '#888'
    ctx.fillRect(0, y - gap / 2 - 1, W, 2)
  }
  return c.toDataURL('image/jpeg', 0.9)
}

/** Ảnh đối chiếu: phiếu nắn thẳng, khoanh xanh ô máy chọn, khoanh cam hàng cần rà */
function overlayImage(g: Gray, br: BubbleRead, t: SheetTemplate): string {
  const f = t.frame
  const scale = Math.min(900 / f.w, pxPerUnit(br.H, t) * 1.2)
  const c = grayToCanvas(warpRegion(g, br.H, f, scale))
  const ctx = c.getContext('2d')!
  const X = (x: number) => (x - f.x) * scale
  const Y = (y: number) => (y - f.y) * scale
  for (const d of br.detail) {
    const R = (d.row.r ?? t.bubbleR) * scale
    d.centers.forEach((p, i) => {
      if (d.flagged) {
        ctx.strokeStyle = '#f59e0b'
        ctx.lineWidth = Math.max(2, R * 0.25)
        ctx.beginPath()
        ctx.arc(X(p.x), Y(p.y), R * 1.35, 0, Math.PI * 2)
        ctx.stroke()
      } else if (d.chosen === i) {
        ctx.strokeStyle = '#16a34a'
        ctx.lineWidth = Math.max(2, R * 0.3)
        ctx.beginPath()
        ctx.arc(X(p.x), Y(p.y), R * 1.35, 0, Math.PI * 2)
        ctx.stroke()
      }
    })
  }
  return c.toDataURL('image/jpeg', 0.82)
}

async function callOmrRaw(body: Record<string, unknown>) {
  const token = await authToken()
  const res = await fetch('/api/omr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error || `Máy chủ AI báo lỗi (${res.status}).`)
  return { data: json?.data, model: String(json?.model || '') }
}

interface FieldsRead {
  maDe: string
  maPhach: string
  soPhach: string
  name: string
  stt: string
  classLabel: string
  p3: (string | null)[]
  flags: Record<CellId, string>
  note: string
  model: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseFields(raw: any, n3: number, model: string): FieldsRead {
  const flags: Record<CellId, string> = {}
  const r3 = asArray(raw?.p3)
  const p3: (string | null)[] = []
  for (let i = 0; i < n3; i++) {
    const { value, warn } = normalizeShort(r3[i])
    p3.push(value)
    if (warn) flags[`3.${i + 1}`] = warn
  }
  const names: Record<string, CellId> = { MA_DE: 'made', MA_PHACH: 'phach', SO_PHACH: 'phach', HO_TEN: 'name', STT: 'name', LOP: 'name' }
  for (const u of asArray(raw?.uncertain)) {
    const k = String(u).trim().toUpperCase()
    if (names[k]) {
      if (!flags[names[k]]) flags[names[k]] = `AI không chắc khi đọc ${k.replace('_', ' ').toLowerCase()}`
      continue
    }
    const id = normalizeCellId(String(u))
    if (id && id.startsWith('3.') && !flags[id]) flags[id] = 'AI không chắc (chữ mờ / gạch xoá / lệch ô)'
  }
  const str = (v: unknown) => String(v ?? '').trim()
  return {
    maDe: str(raw?.ma_de),
    maPhach: str(raw?.ma_phach),
    soPhach: str(raw?.so_phach),
    name: str(raw?.ho_ten),
    stt: str(raw?.stt).replace(/\D+/g, ''),
    classLabel: str(raw?.lop),
    p3,
    flags,
    note: str(raw?.ghi_chu),
    model,
  }
}

/**
 * Đọc 1 phiếu tô ô. Phần I/II luôn đọc bằng xử lý ảnh; phần viết tay gửi AI
 * (doubleCheck: 2 model đối chiếu). AI lỗi/hết lượt -> vẫn trả kết quả ô tô, đánh dấu phần viết tay để nhập tay.
 */
export async function readBubbleSheet(
  dataUrl: string,
  cfg: PaperConfig,
  doubleCheck: boolean,
): Promise<ReadResult & { checked: boolean }> {
  const t = templateFor(cfg)
  const { rgba, w, h } = await loadRgba(dataUrl)
  const g = rgbaToGray(rgba, w, h, 2200)
  let br: BubbleRead
  try {
    br = readBubbles(g, t, { n1: cfg.n1, n2: cfg.n2 })
  } catch (e) {
    if (e instanceof OmrError) throw new Error(e.message)
    throw e
  }
  const answers = emptyAnswers(cfg)
  answers.p1 = br.p1
  answers.p2 = br.p2
  const flags: Record<CellId, string> = { ...br.flags }
  const overlay = overlayImage(g, br, t)

  const img = handwritingImage(g, br, t).replace(/^data:image\/\w+;base64,/, '')
  const body = { image: img, mode: 'fields', kind: cfg.sheet, n1: cfg.n1, n2: cfg.n2, n3: cfg.n3 }
  let fields: FieldsRead | null = null
  let checked = false
  let aiError = ''
  if (!doubleCheck) {
    try {
      const a = await callOmrRaw({ ...body, modelOffset: 0 })
      fields = parseFields(a.data, cfg.n3, a.model)
    } catch (e) {
      aiError = (e as Error).message
    }
  } else {
    const [ra, rb] = await Promise.allSettled([callOmrRaw({ ...body, modelOffset: 0 }), callOmrRaw({ ...body, modelOffset: 1 })])
    const ok = [ra, rb].filter((x): x is PromiseFulfilledResult<{ data: unknown; model: string }> => x.status === 'fulfilled')
    if (!ok.length) aiError = (ra as PromiseRejectedResult).reason?.message || 'AI lỗi'
    else {
      const a = parseFields(ok[0].value.data, cfg.n3, ok[0].value.model)
      fields = a
      if (ok.length === 2 && ok[0].value.model !== ok[1].value.model) {
        const b = parseFields(ok[1].value.data, cfg.n3, ok[1].value.model)
        checked = true
        fields = { ...a, model: `${a.model} + ${b.model}`, flags: { ...b.flags, ...a.flags } }
        const show = (v: string | null) => v || 'trống'
        for (let i = 0; i < cfg.n3; i++) {
          const x = a.p3[i],
            y = b.p3[i]
          const same = (!x && !y) || (!!x && !!y && (x === y || paperShortEqual(x, y)))
          if (!same) fields.flags[`3.${i + 1}`] = `2 lần đọc khác nhau: ${show(x)} / ${show(y)}`
        }
        const n = (s: string) => s.replace(/\s+/g, '').toUpperCase()
        if (n(a.maDe) !== n(b.maDe)) fields.flags['made'] = `Mã đề đọc 2 lần khác nhau: ${show(a.maDe)} / ${show(b.maDe)}`
        if (cfg.sheet === 'school' && (normMaPhach(a.maPhach) !== normMaPhach(b.maPhach) || normSoPhach(a.soPhach) !== normSoPhach(b.soPhach)))
          fields.flags['phach'] = `Phách đọc 2 lần khác nhau: ${a.maPhach || '?'} / ${a.soPhach || '?'} và ${b.maPhach || '?'} / ${b.soPhach || '?'}`
        if (cfg.sheet === 'class' && stripVN(a.name) !== stripVN(b.name))
          fields.flags['name'] = `Họ tên đọc 2 lần khác nhau: ${a.name || 'trống'} / ${b.name || 'trống'}`
      }
    }
  }
  if (fields) {
    answers.p3 = fields.p3
    Object.assign(flags, fields.flags)
  } else {
    flags['ai'] = `Chưa đọc được phần viết tay (mã đề${cfg.sheet === 'school' ? ', phách' : ', họ tên'}${cfg.n3 ? ', Phần III' : ''}): ${aiError}. Phần I, II vẫn đã đọc xong — cô nhập tay phần còn lại hoặc bấm Đọc lại sau.`
  }
  return {
    name: fields?.name || '',
    classLabel: fields?.classLabel || '',
    maDe: fields?.maDe || '',
    maPhach: fields?.maPhach || '',
    soPhach: fields?.soPhach || '',
    stt: fields?.stt || '',
    answers,
    flags,
    note: fields?.note || '',
    model: fields ? `Ô tô: xử lý ảnh · Chữ viết: ${fields.model}` : 'Ô tô: xử lý ảnh',
    overlay,
    checked,
  }
}

// ---------------- ĐÁP ÁN TỪ BẢNG ĐÁP ÁN (PDF / ảnh) ----------------

export interface KeyTableItem {
  maDe: string
  answers: PaperAnswers
  flags: Record<CellId, string>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseKeyTable(raw: any, cfg: PaperConfig): KeyTableItem[] {
  const unc = asArray(raw?.uncertain).map((u) => String(u))
  return asArray(raw?.keys).map((k0) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const k = k0 as any
    const maDe = String(k?.ma_de ?? '').trim()
    const parsed = parseAiRead({ p1: k?.p1, p2: k?.p2, p3: k?.p3 }, cfg)
    const flags = { ...parsed.flags }
    for (const u of unc) {
      const [m, cell] = u.includes(':') ? u.split(':') : ['', u]
      if (m.trim() !== maDe && m.trim() !== '') continue
      const id = normalizeCellId(cell)
      if (id && !flags[id]) flags[id] = 'AI không chắc khi đọc bảng đáp án'
    }
    return { maDe, answers: parsed.answers, flags }
  })
}

function mergeKeyItems(list: KeyTableItem[], cfg: PaperConfig): KeyTableItem[] {
  const map = new Map<string, KeyTableItem>()
  for (const it of list) {
    const cur = map.get(it.maDe)
    if (!cur) {
      map.set(it.maDe, { maDe: it.maDe, answers: fitAnswers(it.answers, cfg), flags: { ...it.flags } })
      continue
    }
    // cùng mã đề xuất hiện ở nhiều trang: lấp chỗ trống, chỗ khác nhau thì đánh dấu
    const a = cur.answers,
      b = it.answers
    for (let i = 0; i < cfg.n1; i++) {
      if (!a.p1[i]) a.p1[i] = b.p1[i]
      else if (b.p1[i] && b.p1[i] !== a.p1[i]) cur.flags[`1.${i + 1}`] = `Hai chỗ trong file ghi khác nhau: ${a.p1[i]} / ${b.p1[i]}`
    }
    for (let i = 0; i < cfg.n2; i++)
      for (let j = 0; j < 4; j++) {
        if (a.p2[i][j] === null) a.p2[i][j] = b.p2[i]?.[j] ?? null
        else if (typeof b.p2[i]?.[j] === 'boolean' && b.p2[i][j] !== a.p2[i][j])
          cur.flags[`2.${i + 1}${TF_KEYS[j]}`] = 'Hai chỗ trong file ghi khác nhau'
      }
    for (let i = 0; i < cfg.n3; i++) {
      if (!a.p3[i]) a.p3[i] = b.p3[i]
      else if (b.p3[i] && !paperShortEqual(a.p3[i]!, b.p3[i]!)) cur.flags[`3.${i + 1}`] = `Hai chỗ trong file ghi khác nhau: ${a.p3[i]} / ${b.p3[i]}`
    }
    Object.assign(cur.flags, it.flags)
  }
  return [...map.values()]
}

/**
 * Đọc bảng đáp án từ các trang ảnh (PDF đã chuyển ảnh, hoặc ảnh chụp).
 * Đọc 2 lần bằng 2 model và đối chiếu từng ô; trả về đáp án theo từng mã đề.
 */
export async function readKeyTable(images: string[], cfg: PaperConfig, onProgress?: (i: number) => void): Promise<KeyTableItem[]> {
  const all: KeyTableItem[] = []
  let lastErr = ''
  for (let p = 0; p < images.length; p++) {
    onProgress?.(p + 1)
    const body = { image: images[p].replace(/^data:image\/\w+;base64,/, ''), mode: 'keytable', n1: cfg.n1, n2: cfg.n2, n3: cfg.n3 }
    const [ra, rb] = await Promise.allSettled([callOmrRaw({ ...body, modelOffset: 0 }), callOmrRaw({ ...body, modelOffset: 1 })])
    const ok = [ra, rb].filter((x): x is PromiseFulfilledResult<{ data: unknown; model: string }> => x.status === 'fulfilled')
    if (!ok.length) {
      lastErr = (ra as PromiseRejectedResult).reason?.message || 'AI lỗi'
      continue
    }
    const A = parseKeyTable(ok[0].value.data, cfg)
    if (ok.length === 2 && ok[0].value.model !== ok[1].value.model) {
      const B = parseKeyTable(ok[1].value.data, cfg)
      for (const a of A) {
        const b = B.find((x) => x.maDe === a.maDe) || (A.length === 1 && B.length === 1 ? B[0] : undefined)
        if (!b) {
          a.flags['all'] = 'Lần đọc thứ hai không thấy mã đề này — hãy rà kĩ'
          continue
        }
        const c = crossCheck(
          { name: '', classLabel: '', maDe: a.maDe, answers: a.answers, flags: a.flags, note: '', model: '' },
          { name: '', classLabel: '', maDe: b.maDe, answers: fitAnswers(b.answers, cfg), flags: {}, note: '', model: '' },
          cfg,
        )
        delete c.flags['made']
        a.flags = { ...b.flags, ...c.flags }
      }
    } else {
      for (const a of A) a.flags['all'] = a.flags['all'] || 'Chỉ đọc được 1 lần (không có model thứ hai để đối chiếu) — hãy rà kĩ'
    }
    all.push(...A)
  }
  if (!all.length) throw new Error(lastErr || 'Không tìm thấy bảng đáp án trong file.')
  return mergeKeyItems(all, cfg)
}
