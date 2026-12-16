/** Tiện ích cho tính năng "Nhắc nộp học phí tự động". */

/**
 * Chuẩn hóa số điện thoại di động Việt Nam về dạng 10 số bắt đầu bằng 0.
 * - Xóa khoảng trắng / ký tự đặc biệt.
 * - "+84xxxxxxxxx" hoặc "84xxxxxxxxx" (11 số) -> "0xxxxxxxxx".
 * - 9 số bắt đầu bằng 3, 5, 7, 8, 9 (mất số 0 đầu do Excel) -> thêm "0".
 * Trả về chuỗi rỗng nếu không hợp lệ (trống, sai độ dài...).
 */
export function normalizeVNPhone(raw: unknown): string {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (!d) return ''
  if (d.startsWith('84') && d.length === 11) d = '0' + d.slice(2)
  else if (d.length === 9 && /^[35789]/.test(d)) d = '0' + d
  return /^0\d{9}$/.test(d) ? d : ''
}

/** Chuyển tiếng Việt có dấu sang không dấu: "Đỗ Thành Khiêm" -> "Do Thanh Khiem". */
export function removeVietnameseTones(str: string): string {
  return String(str ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ReminderSettings {
  kyHoc: string
  hanNop: string
  soTien: string
  nganHang: string
  soTaiKhoan: string
  chuTaiKhoan: string
  template: string
  emailSubject: string
}

export interface WebhookSettings {
  url: string
  token: string
}

export const DEFAULT_TEMPLATE = `Chào bạn {ho_ten} (Mã HS: {ma_hs}),
Lớp học xin thông báo học phí {ky_hoc} của bạn hiện đang ở trạng thái chưa hoàn thành. Bạn vui lòng hoàn tất học phí trước ngày {han_nop} với số tiền {so_tien}đ theo thông tin sau:
- Ngân hàng: {ngan_hang}
- Số tài khoản: {so_tai_khoan} – Chủ TK: {chu_tai_khoan}
- Nội dung CK: {ma_hs} {ho_ten_khong_dau} nop hoc phi

Nếu bạn đã chuyển khoản, vui lòng phản hồi lại tin nhắn kèm ảnh biên lai để lớp cập nhật trạng thái nhé. Cảm ơn bạn!`

export const DEFAULT_SETTINGS: ReminderSettings = {
  kyHoc: '',
  hanNop: '',
  soTien: '',
  nganHang: '',
  soTaiKhoan: '',
  chuTaiKhoan: '',
  template: DEFAULT_TEMPLATE,
  emailSubject: 'Nhắc nộp học phí {ky_hoc}',
}

const SETTINGS_KEY = 'tuition_reminder_settings_v1'
const WEBHOOK_KEY = 'tuition_reminder_webhook_v1'

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return { ...fallback, ...(JSON.parse(raw) as object) } as T
  } catch {
    return fallback
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* localStorage đầy hoặc bị chặn (chế độ riêng tư) — bỏ qua, không làm hỏng giao diện */
  }
}

export const loadSettings = () => readJSON<ReminderSettings>(SETTINGS_KEY, DEFAULT_SETTINGS)
export const saveSettings = (s: ReminderSettings) => writeJSON(SETTINGS_KEY, s)
export const loadWebhook = () => readJSON<WebhookSettings>(WEBHOOK_KEY, { url: '', token: '' })
export const saveWebhook = (w: WebhookSettings) => writeJSON(WEBHOOK_KEY, w)

/** Danh sách học sinh đã được nhắc, lưu theo lớp + kỳ học phí để không gửi trùng. */
function remindedKey(classId: string, kyHoc: string) {
  return `tuition_reminded_v1_${classId}_${kyHoc.trim().toLowerCase()}`
}
export function loadReminded(classId: string, kyHoc: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(remindedKey(classId, kyHoc)) || '[]')
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}
export function saveReminded(classId: string, kyHoc: string, ids: string[]) {
  writeJSON(remindedKey(classId, kyHoc), ids)
}

export interface ReminderStudent {
  id: string
  student_code: string
  full_name: string
  phone?: string | null
}

/** Thay các biến {…} trong mẫu bằng dữ liệu thực. Biến không nhận ra được giữ nguyên. */
export function renderMessage(template: string, s: ReminderSettings, st: ReminderStudent): string {
  const vars: Record<string, string> = {
    ho_ten: st.full_name.trim(),
    ma_hs: st.student_code,
    ho_ten_khong_dau: removeVietnameseTones(st.full_name),
    ky_hoc: s.kyHoc,
    han_nop: s.hanNop,
    so_tien: s.soTien,
    ngan_hang: s.nganHang,
    so_tai_khoan: s.soTaiKhoan,
    chu_tai_khoan: s.chuTaiKhoan,
  }
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in vars ? vars[key] : m))
}

/** Copy vào clipboard; có phương án dự phòng cho trình duyệt/ngữ cảnh không có Clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* thử cách dự phòng bên dưới */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}
