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
import { shortAnswerEqual } from './scoring'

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
}

export const DEFAULT_CONFIG: PaperConfig = {
  n1: 12,
  n2: 4,
  n3: 6,
  p1: 0.25,
  p2: 1,
  p3: 0.5,
  tfMethod: 'ministry_partial',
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
  const s = s0.replace(/[−–—]/g, '-').replace(/\s+/g, '')
  // Kí tự hợp lệ của phiếu trả lời ngắn: chữ số, dấu trừ, dấu phẩy/chấm
  if (/^-?\d+([.,]\d+)?$/.test(s)) return { value: s, warn: '' }
  return { value: s, warn: `Đọc được "${s0}" — không phải một số` }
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
    const same = (!x && !y) || (!!x && !!y && (x === y || shortAnswerEqual(x, y)))
    if (!same) flags[`3.${i + 1}`] = `2 lần đọc khác nhau: ${show(x)} / ${show(y)}`
  }
  if (a.maDe && b.maDe && a.maDe !== b.maDe) flags['made'] = `Mã đề đọc 2 lần khác nhau: ${a.maDe} / ${b.maDe}`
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
    .map((v, i) => (v && !/^-?\d+([.,]\d+)?$/.test(v.replace(/\s+/g, '').replace(/[−–]/g, '-')) ? `3.${i + 1}` : ''))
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

const MINISTRY_RATIO = [0, 0.1, 0.25, 0.5, 1]

const r2 = (x: number) => Math.round(x * 100) / 100

export function scorePaper(ans: PaperAnswers, key: PaperAnswers, cfg: PaperConfig): PartScores {
  const correct: Record<CellId, boolean> = {}
  let s1 = 0
  for (let i = 0; i < cfg.n1; i++) {
    const ok = !!ans.p1[i] && ans.p1[i] === key.p1[i]
    correct[`1.${i + 1}`] = ok
    if (ok) s1 += cfg.p1
  }

  let s2 = 0
  for (let i = 0; i < cfg.n2; i++) {
    let k = 0
    for (let j = 0; j < 4; j++) {
      const a = ans.p2[i]?.[j]
      const ok = typeof a === 'boolean' && a === key.p2[i]?.[j]
      correct[`2.${i + 1}${TF_KEYS[j]}`] = ok
      if (ok) k++
    }
    s2 += cfg.tfMethod === 'ministry_partial' ? cfg.p2 * MINISTRY_RATIO[k] : (cfg.p2 * k) / 4
  }

  let s3 = 0
  for (let i = 0; i < cfg.n3; i++) {
    const ok = !!ans.p3[i] && shortAnswerEqual(ans.p3[i] || '', key.p3[i] || '')
    correct[`3.${i + 1}`] = ok
    if (ok) s3 += cfg.p3
  }

  const max = cfg.n1 * cfg.p1 + cfg.n2 * cfg.p2 + cfg.n3 * cfg.p3
  return { p1: r2(s1), p2: r2(s2), p3: r2(s3), total: r2(s1 + s2 + s3), max: r2(max), correct }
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
