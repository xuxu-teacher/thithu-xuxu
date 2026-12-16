/**
 * Vercel Serverless Function — NHẮC HỌC PHÍ qua GMAIL (miễn phí, gửi hàng loạt bằng 1 nút).
 *
 * Trình duyệt giáo viên gọi hàm này lần lượt cho từng học sinh. Máy chủ kiểm tra: người gọi là
 * giáo viên đăng nhập, là chủ lớp, học sinh thuộc lớp và có Gmail, rồi gửi qua SMTP của Gmail.
 *
 * Biến môi trường trên Vercel:
 *   SUPABASE_SERVICE_ROLE_KEY – đã có
 *   GMAIL_USER          – địa chỉ Gmail dùng để gửi (VD: uyentho2023@gmail.com)
 *   GMAIL_APP_PASSWORD  – "Mật khẩu ứng dụng" 16 ký tự của Gmail đó (cần bật xác minh 2 bước)
 *   GMAIL_FROM_NAME     – tuỳ chọn, tên hiển thị (mặc định "Lớp Toán Xu Xu")
 *
 * Body JSON: { class_id, student_id, subject, message }
 */
import nodemailer from 'nodemailer'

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

function sbConfig() {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''
  const service = env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || !service) throw new HttpError(500, 'Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY trên Vercel.')
  return { url, anon, service }
}

async function sb<T = unknown>(path: string): Promise<T> {
  const { url, service } = sbConfig()
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: service, Authorization: `Bearer ${service}` } })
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

async function actionSend(body: Record<string, unknown>, authHeader: string | undefined) {
  const teacherId = await getTeacherId(authHeader)
  const classId = uuidParam(body.class_id, 'class_id')
  const studentId = uuidParam(body.student_id, 'student_id')
  const subject = String(body.subject ?? '').trim().slice(0, 150)
  const message = String(body.message ?? '').trim().slice(0, 5000)
  if (!subject || !message) throw new HttpError(400, 'Thiếu tiêu đề hoặc nội dung email.')

  const user = env.GMAIL_USER
  const pass = (env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '')
  if (!user || !pass) throw new HttpError(500, 'Máy chủ chưa cấu hình GMAIL_USER / GMAIL_APP_PASSWORD trên Vercel (xem SETUP_EMAIL.md).')

  const cls = await sb<{ id: string }[]>(`classes?id=eq.${classId}&teacher_id=eq.${teacherId}&select=id`)
  if (!cls?.length) throw new HttpError(403, 'Bạn không phải giáo viên của lớp này.')
  const st = await sb<{ email: string | null; tuition_paid: boolean }[]>(
    `students?id=eq.${studentId}&class_id=eq.${classId}&select=email,tuition_paid`,
  )
  if (!st?.length) throw new HttpError(404, 'Không tìm thấy học sinh trong lớp.')
  if (st[0].tuition_paid) throw new HttpError(409, 'Học sinh này đã nộp học phí — không cần nhắc.')
  const to = (st[0].email || '').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new HttpError(422, 'Học sinh chưa có Gmail.')

  const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } })
  try {
    await transporter.sendMail({
      from: `"${(env.GMAIL_FROM_NAME || 'Lớp Toán Xu Xu').replace(/"/g, '')}" <${user}>`,
      to,
      subject,
      text: message,
    })
  } catch (e) {
    const msg = (e as { message?: string }).message || ''
    if (/Invalid login|Username and Password not accepted|535/i.test(msg))
      throw new HttpError(502, 'Gmail từ chối đăng nhập — kiểm tra GMAIL_USER và Mật khẩu ứng dụng.')
    if (/quota|limit|550-5.4.5|421/i.test(msg)) throw new HttpError(502, 'Gmail đã đạt giới hạn gửi trong ngày (khoảng 500 email).')
    throw new HttpError(502, `Gửi email thất bại: ${msg.slice(0, 150)}`)
  }
  return { ok: true }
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
