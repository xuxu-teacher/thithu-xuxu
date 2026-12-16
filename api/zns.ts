/**
 * Vercel Serverless Function — NHẮC HỌC PHÍ qua Zalo OA / ZNS (gửi tự động, không cần thao tác từng em).
 *
 * Giáo viên bấm 1 nút ở trang chi tiết lớp -> trình duyệt gọi hàm này lần lượt cho từng học sinh.
 * Máy chủ tự kiểm tra: người gọi là giáo viên đăng nhập, học sinh thuộc lớp của giáo viên đó,
 * chuẩn hóa SĐT, dựng tham số mẫu ZNS rồi gọi Zalo. Token Zalo tự làm mới và lưu ở bảng
 * `zalo_oa_tokens` (xem supabase/schema_zns.sql) — không bao giờ lộ ra trình duyệt.
 *
 * Biến môi trường trên Vercel:
 *   SUPABASE_SERVICE_ROLE_KEY – đã có
 *   ZALO_APP_ID, ZALO_APP_SECRET – ứng dụng Zalo (developers.zalo.me) đã liên kết với OA
 *   ZALO_ZNS_TEMPLATE_ID       – ID mẫu ZNS đã được Zalo duyệt
 *   ZALO_ZNS_DEV               – tuỳ chọn, "1" = chế độ thử nghiệm (chỉ gửi tới quản trị OA, không tính phí)
 *
 * Body JSON: { class_id, student_id, params: { ky_hoc, han_nop, so_tien, ngan_hang, so_tai_khoan, chu_tai_khoan } }
 */

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: any }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: (code: number) => Res; json: (data: any) => void; setHeader: (k: string, v: string) => void }

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuidParam(v: unknown, name: string): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new HttpError(400, `Thiếu hoặc sai ${name}.`)
  return v.toLowerCase()
}

// ───── Supabase (REST, service role) ─────
function sbConfig() {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''
  const service = env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || !service) throw new HttpError(500, 'Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY trên Vercel.')
  return { url, anon, service }
}

async function sb<T = unknown>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
  const { url, service } = sbConfig()
  const headers: Record<string, string> = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }
  if (init.prefer) headers.Prefer = init.prefer
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method || 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await r.text()
  if (!r.ok) throw new HttpError(500, `Lỗi cơ sở dữ liệu: ${text.slice(0, 200)}`)
  return (text ? JSON.parse(text) : null) as T
}

async function getTeacherId(authHeader: string | undefined): Promise<string> {
  if (!authHeader?.startsWith('Bearer ')) throw new HttpError(401, 'Cần đăng nhập tài khoản giáo viên.')
  const { url, anon, service } = sbConfig()
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon || service, Authorization: authHeader } })
  if (!r.ok) throw new HttpError(401, 'Phiên đăng nhập hết hạn — hãy đăng nhập lại.')
  const user = (await r.json().catch(() => null)) as { id?: string } | null
  if (!user?.id) throw new HttpError(401, 'Không xác định được tài khoản.')
  return user.id
}

// ───── Chuẩn hóa dữ liệu ─────
/** SĐT di động VN -> dạng quốc tế 84xxxxxxxxx (Zalo yêu cầu). Trả '' nếu không hợp lệ. */
function toZaloPhone(raw: unknown): string {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (d.startsWith('84') && d.length === 11) return d
  if (d.length === 9 && /^[35789]/.test(d)) d = '0' + d
  return /^0\d{9}$/.test(d) ? '84' + d.slice(1) : ''
}

function removeTones(s: string): string {
  return s.replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
}

const str = (v: unknown, max = 100) => String(v ?? '').trim().slice(0, max)

// ───── Token Zalo OA ─────
interface TokenRow {
  id: number
  access_token: string
  refresh_token: string
  expires_at: string
}

async function loadToken(): Promise<TokenRow> {
  const rows = await sb<TokenRow[]>('zalo_oa_tokens?id=eq.1&select=*')
  if (!rows?.length)
    throw new HttpError(500, 'Chưa có token Zalo OA trong bảng zalo_oa_tokens (xem SETUP_ZNS.md, bước 4).')
  return rows[0]
}

async function refreshToken(row: TokenRow): Promise<TokenRow> {
  const appId = env.ZALO_APP_ID
  const secret = env.ZALO_APP_SECRET
  if (!appId || !secret) throw new HttpError(500, 'Máy chủ chưa cấu hình ZALO_APP_ID / ZALO_APP_SECRET trên Vercel.')
  const r = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: secret },
    body: new URLSearchParams({ refresh_token: row.refresh_token, app_id: appId, grant_type: 'refresh_token' }).toString(),
  })
  const j = (await r.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: string | number; error_name?: string; error_reason?: string } | null
  if (!j?.access_token || !j.refresh_token)
    throw new HttpError(502, `Zalo từ chối làm mới token (${j?.error_name || r.status}: ${j?.error_reason || 'không rõ'}). Cần lấy lại refresh token (SETUP_ZNS.md).`)
  const next: TokenRow = {
    id: 1,
    access_token: j.access_token,
    refresh_token: j.refresh_token, // refresh token đổi sau mỗi lần dùng -> PHẢI lưu lại
    expires_at: new Date(Date.now() + (Number(j.expires_in) || 3600) * 1000).toISOString(),
  }
  await sb('zalo_oa_tokens?id=eq.1', { method: 'PATCH', body: next })
  return next
}

async function getAccessToken(forceRefresh = false): Promise<string> {
  let row = await loadToken()
  if (forceRefresh || new Date(row.expires_at).getTime() - Date.now() < 120_000) row = await refreshToken(row)
  return row.access_token
}

// ───── Gửi ZNS ─────
interface ZnsResult {
  error?: number
  message?: string
  data?: { msg_id?: string }
}

async function sendZns(accessToken: string, payload: Record<string, unknown>): Promise<ZnsResult> {
  const r = await fetch('https://business.openapi.zalo.me/message/template', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', access_token: accessToken },
    body: JSON.stringify(payload),
  })
  return ((await r.json().catch(() => null)) as ZnsResult | null) || { error: -1, message: `Zalo trả về HTTP ${r.status}` }
}

/** Giải thích các mã lỗi hay gặp bằng tiếng Việt. */
function explainZnsError(code: number, msg: string): string {
  const known: Record<number, string> = {
    [-118]: 'Số điện thoại này không có tài khoản Zalo',
    [-119]: 'Số điện thoại không nhận được tin ZNS (đã từ chối hoặc không dùng Zalo)',
    [-124]: 'Token Zalo không hợp lệ',
    [-132]: 'Sai tham số mẫu ZNS (tên/độ dài biến không khớp mẫu đã duyệt)',
    [-133]: 'Mẫu ZNS chưa được duyệt hoặc không thuộc OA này',
    [-137]: 'Tài khoản OA không đủ số dư để gửi ZNS',
    [-139]: 'Người nhận đã từ chối nhận loại tin này',
    [-141]: 'Người nhận đã từ chối nhận tin ZNS từ OA',
    [-144]: 'Vượt hạn mức gửi trong ngày',
    [-155]: 'Đã gửi trùng — Zalo giới hạn số tin giống nhau tới một số điện thoại',
  }
  return `${known[code] || 'Zalo báo lỗi'} (mã ${code}${msg ? `: ${msg}` : ''})`
}

async function actionSend(body: Record<string, unknown>, authHeader: string | undefined) {
  const teacherId = await getTeacherId(authHeader)
  const classId = uuidParam(body.class_id, 'class_id')
  const studentId = uuidParam(body.student_id, 'student_id')

  const templateId = env.ZALO_ZNS_TEMPLATE_ID
  if (!templateId) throw new HttpError(500, 'Máy chủ chưa cấu hình ZALO_ZNS_TEMPLATE_ID trên Vercel (xem SETUP_ZNS.md).')

  // Giáo viên phải là chủ lớp; học sinh phải thuộc lớp đó.
  const cls = await sb<{ id: string }[]>(`classes?id=eq.${classId}&teacher_id=eq.${teacherId}&select=id`)
  if (!cls?.length) throw new HttpError(403, 'Bạn không phải giáo viên của lớp này.')
  const st = await sb<{ id: string; student_code: string; full_name: string; phone: string | null; tuition_paid: boolean }[]>(
    `students?id=eq.${studentId}&class_id=eq.${classId}&select=id,student_code,full_name,phone,tuition_paid`,
  )
  if (!st?.length) throw new HttpError(404, 'Không tìm thấy học sinh trong lớp.')
  const s = st[0]
  if (s.tuition_paid) throw new HttpError(409, 'Học sinh này đã nộp học phí — không cần nhắc.')

  const phone = toZaloPhone(s.phone)
  if (!phone) throw new HttpError(422, 'Học sinh chưa có số điện thoại hợp lệ.')

  const p = (body.params || {}) as Record<string, unknown>
  const templateData = {
    ho_ten: str(s.full_name, 60),
    ma_hs: str(s.student_code, 30),
    ky_hoc: str(p.ky_hoc, 30),
    han_nop: str(p.han_nop, 30),
    so_tien: str(p.so_tien, 30),
    ngan_hang: str(p.ngan_hang, 60),
    so_tai_khoan: str(p.so_tai_khoan, 30),
    chu_tai_khoan: str(p.chu_tai_khoan, 60),
    noi_dung_ck: str(`${s.student_code} ${removeTones(s.full_name)} nop hoc phi`, 100),
  }

  const payload: Record<string, unknown> = {
    phone,
    template_id: templateId,
    template_data: templateData,
    tracking_id: `hp-${s.id.slice(0, 8)}-${Date.now().toString(36)}`,
  }
  if (env.ZALO_ZNS_DEV === '1') payload.mode = 'development'

  let result = await sendZns(await getAccessToken(), payload)
  if (result.error === -124) result = await sendZns(await getAccessToken(true), payload) // token hết hạn giữa chừng
  if (result.error !== 0) throw new HttpError(502, explainZnsError(result.error ?? -1, result.message || ''))
  return { ok: true, msg_id: result.data?.msg_id || null }
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ hỗ trợ POST.' })
  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {}
    const authRaw = req.headers['authorization']
    const auth = Array.isArray(authRaw) ? authRaw[0] : authRaw
    return res.status(200).json(await actionSend(body, auth))
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    return res.status(status).json({ error: (e as Error).message || 'Lỗi máy chủ.' })
  }
}
