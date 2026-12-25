import { FormEvent, ReactNode, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { callRpc } from '../utils/net'

/** Đã có Gmail thì không hỏi lại máy chủ nữa trong phiên làm việc này. */
const okKey = (studentId: string) => `email_ok:${studentId}`
function rememberOk(studentId: string) {
  try {
    sessionStorage.setItem(okKey(studentId), '1')
  } catch {
    /* bỏ qua */
  }
}
function isKnownOk(studentId?: string): boolean {
  try {
    return !!studentId && sessionStorage.getItem(okKey(studentId)) === '1'
  } catch {
    return false
  }
}

const GMAIL_RE = /^[a-z0-9._+-]+@gmail\.com$/i

/**
 * Bắt học sinh nhập Gmail một lần (để lớp gửi nhắc học phí/thông báo qua email).
 * Nếu máy chủ chưa có cột/hàm email (chưa chạy schema_student_email.sql) hoặc mạng lỗi
 * thì KHÔNG chặn học sinh — cho vào bình thường.
 */
export default function StudentEmailGate({ children }: { children: ReactNode }) {
  const { student, logoutStudent } = useAuth()
  const [state, setState] = useState<'loading' | 'need' | 'ok'>(() => (isKnownOk(student?.id) ? 'ok' : 'loading'))
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!student) return
    if (isKnownOk(student.id)) return setState('ok')
    let alive = true
    setState('loading')
    // Quá 6 giây hoặc lỗi -> cho vào luôn, không để học sinh kẹt trước giờ thi.
    callRpc<string | null>('get_my_email', { p_student_id: student.id }, { retries: 0, timeoutMs: 6000 }).then((r) => {
      if (!alive) return
      if (r.error) return setState('ok')
      if (!r.data?.trim()) return setState('need')
      rememberOk(student.id)
      setState('ok')
    })
    return () => {
      alive = false
    }
  }, [student?.id])

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!student) return
    const v = email.trim().toLowerCase()
    if (!GMAIL_RE.test(v)) return setError('Vui lòng nhập đúng địa chỉ Gmail của em (dạng ten@gmail.com).')
    setSaving(true)
    setError(null)
    const { error: e } = await supabase.rpc('set_my_email', { p_student_id: student.id, p_email: v })
    setSaving(false)
    if (e) return setError(e.message)
    rememberOk(student.id)
    setState('ok')
  }

  if (state === 'loading') return <div className="container">Đang tải...</div>
  if (state === 'ok') return <>{children}</>

  return (
    <div className="container" style={{ maxWidth: 440 }}>
      <div className="card">
        <h2>Nhập Gmail của em</h2>
        <p>Lớp dùng Gmail để gửi thông báo (học phí, lịch thi...). Em chỉ cần nhập một lần.</p>
        <form onSubmit={handleSubmit}>
          <label>Gmail</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ten@gmail.com" required autoFocus />
          {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
          <button className="btn" type="submit" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu và tiếp tục'}
          </button>{' '}
          <button className="btn secondary" type="button" onClick={logoutStudent}>
            Đăng xuất
          </button>
        </form>
      </div>
    </div>
  )
}
