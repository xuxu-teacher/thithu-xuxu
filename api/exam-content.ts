/**
 * Vercel Serverless Function — NỘI DUNG ĐỀ THI CÓ BỘ NHỚ ĐỆM.
 *
 * GET /api/exam-content?id=<exam_id>&v=<content_version>
 * Vercel CDN giữ bản sao theo đúng địa chỉ này nên cả lớp vào thi cùng lúc chỉ tốn vài lượt đọc
 * cơ sở dữ liệu. GV sửa đề -> content_version tăng -> địa chỉ mới -> học sinh nhận bản mới.
 *
 * An toàn: hàm SQL get_exam_content chỉ trả đề khi ĐÃ tới giờ mở cổng và không bao giờ kèm đáp án,
 * lời giải (học sinh nhận riêng qua get_exam_solutions sau khi nộp bài).
 */

// Không phụ thuộc @types/node
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

type Req = { method?: string; query: Record<string, string | string[] | undefined> }
type Res = {
  status: (code: number) => Res
  json: (data: unknown) => void
  send: (body: string) => void
  setHeader: (k: string, v: string) => void
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DB_TIMEOUT_MS = 10_000
const MAX_RESPONSE_CHARS = 4_000_000 // Vercel giới hạn 4,5 MB; đề lớn hơn thì trình duyệt đọc thẳng Supabase

interface Loaded {
  status: number
  body: string
  version?: number
}

/** Nhiều request tới cùng lúc khi CDN chưa có bản sao -> dùng chung một lượt đọc cơ sở dữ liệu. */
const inFlight = new Map<string, Promise<Loaded>>()

async function load(examId: string): Promise<Loaded> {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''
  if (!url || !key) return { status: 501, body: 'Máy chủ chưa cấu hình Supabase.' }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), DB_TIMEOUT_MS)
  try {
    const r = await fetch(`${url}/rest/v1/rpc/get_exam_content`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_exam_id: examId }),
      signal: ctrl.signal,
    })
    const text = await r.text()
    if (!r.ok) return { status: r.status === 404 ? 501 : 503, body: 'Chưa đọc được đề thi.' }
    const data = JSON.parse(text) as { version: number } | null
    if (!data) return { status: 403, body: 'Đề thi không tồn tại hoặc chưa mở cổng.' }
    if (text.length > MAX_RESPONSE_CHARS) return { status: 413, body: 'Đề quá lớn.' }
    return { status: 200, body: text, version: data.version }
  } catch {
    return { status: 503, body: 'Không kết nối được cơ sở dữ liệu.' }
  } finally {
    clearTimeout(timer)
  }
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Chỉ hỗ trợ GET.' })

  const id = typeof req.query.id === 'string' ? req.query.id.toLowerCase() : ''
  const v = typeof req.query.v === 'string' && /^\d{1,9}$/.test(req.query.v) ? Number(req.query.v) : null
  if (!UUID_RE.test(id) || v === null) return res.status(400).json({ error: 'Thiếu hoặc sai tham số.' })

  const key = `${id}:${v}`
  let job = inFlight.get(key)
  if (!job) {
    job = load(id).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
  }
  const r = await job
  if (r.status !== 200) return res.status(r.status).json({ error: r.body })

  // Chỉ lưu đệm khi đúng phiên bản được hỏi — tránh giữ nội dung cũ dưới địa chỉ của bản mới.
  if (r.version === v) res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.status(200).send(r.body)
}
