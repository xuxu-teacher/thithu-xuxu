import { supabase } from '../lib/supabaseClient'
import { EssayAnswerView } from '../types'
import { backoffDelay, isTransientStatus, sleep } from './net'

const REQUEST_TIMEOUT_MS = 75_000 // hàm trên Vercel chạy tối đa 60 giây

/**
 * Gọi API máy chủ /api/essay (Phần IV tự luận: tải ảnh bài làm, AI chấm).
 * Giáo viên đang đăng nhập thì tự gửi kèm access token để máy chủ xác nhận quyền.
 * `retries` chỉ dùng cho thao tác đọc: tải ảnh lên mà tự gọi lại có thể bị trùng ảnh.
 */
async function call<T>(body: Record<string, unknown>, retries = 0): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const { data } = await supabase.auth.getSession()
  if (data.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`

  let r: Response | null = null
  for (let attempt = 1; ; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS)
    r = await fetch('/api/essay', { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal }).catch(() => null)
    clearTimeout(timer)
    if (!isTransientStatus(r?.status ?? 0) || attempt > retries) break
    await sleep(backoffDelay(attempt))
  }
  if (!r) throw new Error('Mất kết nối mạng — kiểm tra Wi-Fi/4G rồi thử lại.')
  const json = await r.json().catch(() => null)
  if (!r.ok) throw new Error(json?.error || `Lỗi máy chủ (HTTP ${r.status}).`)
  return json as T
}

export const MAX_ESSAY_IMAGES = 4

/**
 * Nén ảnh chụp từ điện thoại trước khi gửi (ảnh gốc 3–8 MB -> khoảng 300–800 KB):
 * cạnh dài tối đa 1800px, JPEG chất lượng 0.82 — đủ nét để AI đọc chữ viết tay.
 * Dùng thẻ <img> để trình duyệt tự xoay đúng chiều theo EXIF.
 */
export async function compressImage(file: File, maxSide = 1800, quality = 0.82): Promise<string> {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))
    throw new Error('File được chọn không phải ảnh.')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () =>
        reject(new Error('Không đọc được ảnh này (định dạng HEIC?). Hãy chụp lại bằng nút "Chụp ảnh" hoặc chọn ảnh JPG.'))
      el.src = url
    })
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) throw new Error('Ảnh bị lỗi, hãy chụp lại.')
    const scale = Math.min(1, maxSide / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    let dataUrl = canvas.toDataURL('image/jpeg', quality)
    // Vẫn quá ~2.5 MB (ảnh rất nhiều chi tiết) -> nén mạnh hơn
    if (dataUrl.length > 3_400_000) dataUrl = canvas.toDataURL('image/jpeg', 0.6)
    return dataUrl
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function uploadEssayImage(examId: string, studentId: string, questionId: string, dataUrl: string) {
  return call<{ path: string; url: string; count: number }>({
    action: 'upload',
    exam_id: examId,
    student_id: studentId,
    question_id: questionId,
    image: dataUrl,
  })
}

export function removeEssayImage(examId: string, studentId: string, questionId: string, path: string) {
  return call<{ removed: boolean }>({
    action: 'remove',
    exam_id: examId,
    student_id: studentId,
    question_id: questionId,
    path,
  })
}

/** studentId bỏ trống = toàn bộ bài của đề (chỉ giáo viên). */
export async function listEssays(examId: string, studentId?: string): Promise<EssayAnswerView[]> {
  const r = await call<{ essays: EssayAnswerView[] }>({ action: 'list', exam_id: examId, student_id: studentId || null }, 3)
  return r.essays || []
}

export function gradeEssay(examId: string, studentId: string, questionId: string, force = false) {
  return call<{ status?: string; ai_score?: number; total?: number; error?: string; skipped?: boolean }>({
    action: 'grade',
    exam_id: examId,
    student_id: studentId,
    question_id: questionId,
    force,
  })
}

/**
 * Chấm các bài tự luận còn chờ/lỗi. Chạy tối đa `concurrency` bài cùng lúc để không vượt
 * hạn mức AI miễn phí (số lượt/phút). Không ném lỗi — trả về số bài chấm xong/thất bại.
 */
export async function gradePending(
  items: { examId: string; studentId: string; questionId: string }[],
  opts: { concurrency?: number; force?: boolean; onDone?: (i: number, ok: boolean, msg?: string) => void } = {},
): Promise<{ ok: number; failed: number }> {
  let ok = 0
  let failed = 0
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      const it = items[i]
      try {
        const r = await gradeEssay(it.examId, it.studentId, it.questionId, !!opts.force)
        const good = r.status === 'graded' || (r.skipped === true && r.status !== 'error')
        if (good) ok++
        else failed++
        opts.onDone?.(i, good, r.error)
      } catch (e) {
        failed++
        opts.onDone?.(i, false, (e as Error).message)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 2, items.length)) }, worker))
  return { ok, failed }
}

/** Điểm hiện hành của 1 bài tự luận: GV sửa > AI chấm > 0. */
export function essayEffectiveScore(e: Pick<EssayAnswerView, 'teacher_score' | 'ai_score'>, max: number): number {
  const v = e.teacher_score ?? e.ai_score ?? 0
  return Math.min(max, Math.max(0, Number(v)))
}
