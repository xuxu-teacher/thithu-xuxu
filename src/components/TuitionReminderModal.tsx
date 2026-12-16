import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { Student } from '../types'
import {
  DEFAULT_TEMPLATE,
  ReminderSettings,
  WebhookSettings,
  copyText,
  loadReminded,
  loadSettings,
  loadWebhook,
  normalizeVNPhone,
  renderMessage,
  saveReminded,
  saveSettings,
  saveWebhook,
} from '../utils/tuitionReminder'

interface Props {
  classId: string
  /** Danh sách học sinh đang có trạng thái "Chưa nộp". */
  students: Student[]
  onClose: () => void
}

type SendStatus = 'idle' | 'sending' | 'success' | 'failed'
interface SendState {
  status: SendStatus
  error?: string
}

const SEND_DELAY_MS = 500
const REQUEST_TIMEOUT_MS = 15000
const EMAIL_TIMEOUT_MS = 30000
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(30, 21, 51, 0.55)',
  zIndex: 1000,
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  overflowY: 'auto',
  padding: '24px 12px',
}
const modalStyle: CSSProperties = {
  background: 'var(--card)',
  borderRadius: 'var(--radius)',
  boxShadow: 'var(--shadow-lg)',
  width: '100%',
  maxWidth: 1040,
  padding: 24,
}
const sectionStyle: CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-sm)',
  padding: 16,
  marginBottom: 16,
}

export default function TuitionReminderModal({ classId, students, onClose }: Props) {
  const [settings, setSettings] = useState<ReminderSettings>(() => loadSettings())
  const [webhook, setWebhook] = useState<WebhookSettings>(() => loadWebhook())
  const [tab, setTab] = useState<'zalo' | 'auto' | 'email'>('zalo')
  const [reminded, setReminded] = useState<string[]>(() => loadReminded(classId, loadSettings().kyHoc))
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Tab 2
  const rows = useMemo(
    () =>
      students.map((s) => ({
        student: s,
        phone: normalizeVNPhone(s.phone),
        email: EMAIL_RE.test((s.email || '').trim()) ? (s.email || '').trim() : '',
      })),
    [students]
  )
  const [selected, setSelected] = useState<Set<string>>(() => new Set(students.map((s) => s.id)))
  const [sendStates, setSendStates] = useState<Record<string, SendState>>({})
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [summary, setSummary] = useState<{ ok: number; fail: number } | null>(null)
  const stopRef = useRef(false)

  // Lưu cấu hình vào localStorage mỗi khi thay đổi.
  useEffect(() => saveSettings(settings), [settings])
  useEffect(() => saveWebhook(webhook), [webhook])

  // Đổi kỳ học phí -> nạp lại danh sách đã nhắc của kỳ đó.
  useEffect(() => {
    setReminded(loadReminded(classId, settings.kyHoc))
  }, [classId, settings.kyHoc])

  // Đóng bằng phím Esc (không đóng khi đang gửi hàng loạt).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running, onClose])

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    },
    []
  )

  function showToast(text: string, kind: 'ok' | 'error' = 'ok') {
    setToast({ text, kind })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 4500)
  }

  function markReminded(id: string) {
    setReminded((prev) => {
      if (prev.includes(id)) return prev
      const next = [...prev, id]
      saveReminded(classId, settings.kyHoc, next)
      return next
    })
  }

  function resetReminded() {
    setReminded([])
    saveReminded(classId, settings.kyHoc, [])
    setSendStates({})
    setSummary(null)
  }

  function setField<K extends keyof ReminderSettings>(key: K, value: ReminderSettings[K]) {
    setSettings((s) => ({ ...s, [key]: value }))
  }

  const preview = rows[0] ? renderMessage(settings.template, settings, rows[0].student) : ''

  // ───── Tab 1: Zalo cá nhân ─────
  async function handleCopyAndOpen(student: Student, phone: string) {
    if (!phone) {
      showToast(`${student.full_name} chưa có SĐT hợp lệ — không thể mở Zalo.`, 'error')
      return
    }
    const message = renderMessage(settings.template, settings, student)
    // Mở tab ngay trong sự kiện click để trình duyệt không chặn popup.
    const win = window.open(`https://zalo.me/${phone}`, '_blank', 'noopener,noreferrer')
    const ok = await copyText(message)
    if (!ok) {
      showToast('Không copy được tin nhắn. Hãy tự sao chép nội dung ở khung xem trước rồi dán vào Zalo.', 'error')
      return
    }
    if (!win) showToast('Trình duyệt đã chặn cửa sổ mới — hãy cho phép popup cho trang này rồi bấm lại.', 'error')
    else showToast(`Đã copy tin nhắn của ${student.full_name} — chỉ cần dán (Ctrl+V) vào Zalo!`)
    markReminded(student.id)
  }

  // ───── Tab 2: Webhook hàng loạt ─────
  async function postEmail(student: Student): Promise<SendState> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const { data } = await supabase.auth.getSession()
      if (data.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`
      const res = await fetch('/api/email', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          class_id: classId,
          student_id: student.id,
          subject: renderMessage(settings.emailSubject, settings, student),
          message: renderMessage(settings.template, settings, student),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) return { status: 'failed', error: json?.error || `Lỗi máy chủ (HTTP ${res.status})` }
      return { status: 'success' }
    } catch (err: any) {
      if (err?.name === 'AbortError') return { status: 'failed', error: 'Quá thời gian chờ (30 giây)' }
      return { status: 'failed', error: 'Mất kết nối mạng' }
    } finally {
      clearTimeout(timer)
    }
  }

  async function postOne(student: Student, phone: string): Promise<SendState> {
    if (tab === 'email') return postEmail(student)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (webhook.token.trim()) headers.Authorization = webhook.token.trim()
      const res = await fetch(webhook.url.trim(), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          ma_hs: student.student_code,
          ho_ten: student.full_name,
          so_dien_thoai: phone,
          tin_nhan_da_render: renderMessage(settings.template, settings, student),
        }),
      })
      if (!res.ok) return { status: 'failed', error: `Webhook trả về lỗi HTTP ${res.status}` }
      return { status: 'success' }
    } catch (err: any) {
      if (err?.name === 'AbortError') return { status: 'failed', error: 'Quá thời gian chờ (15 giây)' }
      return { status: 'failed', error: 'Lỗi mạng hoặc webhook chưa bật CORS cho trang này' }
    } finally {
      clearTimeout(timer)
    }
  }

  function validateWebhookUrl(): string | null {
    if (tab === 'email') {
      if (!settings.emailSubject.trim()) return 'Hãy nhập tiêu đề email.'
      return null
    }
    const u = webhook.url.trim()
    if (!u) return 'Hãy nhập Webhook URL.'
    try {
      const p = new URL(u)
      if (p.protocol !== 'https:' && p.protocol !== 'http:') return 'Webhook URL phải bắt đầu bằng https:// hoặc http://'
    } catch {
      return 'Webhook URL không hợp lệ.'
    }
    return null
  }

  async function sendOne(student: Student, phone: string): Promise<boolean> {
    setSendStates((p) => ({ ...p, [student.id]: { status: 'sending' } }))
    const result = await postOne(student, phone)
    setSendStates((p) => ({ ...p, [student.id]: result }))
    if (result.status === 'success') markReminded(student.id)
    return result.status === 'success'
  }

  async function handleSendBatch() {
    const urlError = validateWebhookUrl()
    if (urlError) {
      showToast(urlError, 'error')
      return
    }
    const targets = rows.filter((r) => selected.has(r.student.id) && canSend(r))
    if (targets.length === 0) {
      showToast(tab === 'email' ? 'Chưa chọn học sinh nào có Gmail.' : 'Chưa chọn học sinh nào có SĐT hợp lệ.', 'error')
      return
    }
    stopRef.current = false
    setRunning(true)
    setSummary(null)
    setProgress({ done: 0, total: targets.length })
    let ok = 0
    let fail = 0
    for (let i = 0; i < targets.length; i++) {
      if (stopRef.current) break
      const { student, phone } = targets[i]
      if (await sendOne(student, phone)) ok++
      else fail++
      setProgress({ done: i + 1, total: targets.length })
      if (i < targets.length - 1) await sleep(SEND_DELAY_MS)
    }
    setRunning(false)
    setSummary({ ok, fail })
    if (stopRef.current) showToast('Đã dừng gửi theo yêu cầu.', 'error')
  }

  async function handleRetry(student: Student, phone: string) {
    const urlError = validateWebhookUrl()
    if (urlError) {
      showToast(urlError, 'error')
      return
    }
    const ok = await sendOne(student, phone)
    setSummary((s) => {
      if (!s) return s
      return ok ? { ok: s.ok + 1, fail: Math.max(0, s.fail - 1) } : s
    })
  }

  function canSend(r: { phone: string; email: string }) {
    return tab === 'email' ? !!r.email : !!r.phone
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectable = rows.filter(canSend)
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.student.id))
  const selectedCount = selectable.filter((r) => selected.has(r.student.id)).length
  const missingPhone = rows.filter((r) => !r.phone).length
  const missingEmail = rows.filter((r) => !r.email).length

  return (
    <div style={overlayStyle} onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}>
      <div style={modalStyle} role="dialog" aria-modal="true" aria-label="Gửi nhắc học phí">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>📣 Gửi nhắc học phí ({rows.length} học sinh chưa nộp)</h2>
          <button className="btn secondary" onClick={onClose} disabled={running}>
            ✕ Đóng
          </button>
        </div>

        {/* ───── Phần A ───── */}
        <div style={sectionStyle}>
          <h3>A. Thiết lập thông tin & Xem trước tin nhắn</h3>
          <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>Các ô dưới đây tự động lưu trên trình duyệt này, lần sau không cần nhập lại.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 14px' }}>
            <div>
              <label>Kỳ học phí {'{ky_hoc}'}</label>
              <input value={settings.kyHoc} onChange={(e) => setField('kyHoc', e.target.value)} placeholder="VD: tháng 12" />
            </div>
            <div>
              <label>Hạn nộp {'{han_nop}'}</label>
              <input value={settings.hanNop} onChange={(e) => setField('hanNop', e.target.value)} placeholder="VD: 20/12" />
            </div>
            <div>
              <label>Số tiền {'{so_tien}'}</label>
              <input value={settings.soTien} onChange={(e) => setField('soTien', e.target.value)} placeholder="VD: 500.000" />
            </div>
            <div>
              <label>Ngân hàng {'{ngan_hang}'}</label>
              <input value={settings.nganHang} onChange={(e) => setField('nganHang', e.target.value)} placeholder="VD: Vietcombank" />
            </div>
            <div>
              <label>Số tài khoản {'{so_tai_khoan}'}</label>
              <input value={settings.soTaiKhoan} onChange={(e) => setField('soTaiKhoan', e.target.value)} inputMode="numeric" />
            </div>
            <div>
              <label>Chủ tài khoản {'{chu_tai_khoan}'}</label>
              <input value={settings.chuTaiKhoan} onChange={(e) => setField('chuTaiKhoan', e.target.value)} placeholder="VD: NGUYEN THI A" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginTop: 8 }}>
            <div>
              <label>Nội dung tin nhắn (chỉnh sửa trực tiếp)</label>
              <textarea
                value={settings.template}
                onChange={(e) => setField('template', e.target.value)}
                rows={12}
                style={{ width: '100%', fontFamily: 'inherit', fontSize: 13.5 }}
              />
              <button type="button" className="btn secondary" style={{ padding: '4px 12px', fontSize: 12.5 }} onClick={() => setField('template', DEFAULT_TEMPLATE)}>
                ↺ Khôi phục Mẫu 1
              </button>
            </div>
            <div>
              <label>Xem trước thực tế{rows[0] ? ` — ${rows[0].student.full_name}` : ''}</label>
              <div
                style={{
                  whiteSpace: 'pre-wrap',
                  background: 'var(--primary-light)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 12,
                  fontSize: 13.5,
                  minHeight: 200,
                }}
              >
                {preview || 'Không có học sinh nào chưa nộp.'}
              </div>
            </div>
          </div>
        </div>

        {/* ───── Phần B ───── */}
        <div style={sectionStyle}>
          <h3>B. Cách gửi tin nhắn</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <button className={`btn ${tab === 'zalo' ? '' : 'secondary'}`} onClick={() => setTab('zalo')}>
              💬 Gửi nhanh qua Zalo cá nhân
            </button>
            <button className={`btn ${tab === 'auto' ? '' : 'secondary'}`} disabled={running} onClick={() => setTab('auto')}>
              🤖 Gửi tự động hàng loạt (Webhook)
            </button>
            <button className={`btn ${tab === 'email' ? '' : 'secondary'}`} disabled={running} onClick={() => setTab('email')}>
              ✉️ Gửi hàng loạt qua Gmail (1 nút)
            </button>
            {reminded.length > 0 && (
              <button className="btn secondary" style={{ marginLeft: 'auto', fontSize: 12.5 }} onClick={resetReminded}>
                Đặt lại trạng thái "Đã nhắc"
              </button>
            )}
          </div>

          {tab === 'email' && missingEmail > 0 && (
            <p style={{ fontSize: 12.5, color: '#b45309' }}>
              ⚠ {missingEmail} học sinh chưa có Gmail (em sẽ được yêu cầu nhập khi đăng nhập lần tới) — không gửi được cho các em này.
            </p>
          )}
          {tab !== 'email' && missingPhone > 0 && (
            <p style={{ fontSize: 12.5, color: '#b45309' }}>
              ⚠ {missingPhone} học sinh chưa có SĐT hợp lệ (trống hoặc sai định dạng) — không thể gửi cho các em này.
            </p>
          )}

          {tab === 'zalo' && (
            <table className="list">
              <thead>
                <tr>
                  <th>Mã HS</th>
                  <th>Họ tên</th>
                  <th>SĐT đã chuẩn hóa</th>
                  <th>Trạng thái nhắc</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ student, phone }) => {
                  const done = reminded.includes(student.id)
                  return (
                    <tr key={student.id}>
                      <td>{student.student_code}</td>
                      <td>{student.full_name}</td>
                      <td>{phone || <span style={{ color: 'var(--danger)' }}>Thiếu / sai SĐT</span>}</td>
                      <td>
                        <span className={`badge ${done ? 'correct' : 'warn'}`}>{done ? 'Đã nhắc' : 'Chưa nhắc'}</span>
                      </td>
                      <td>
                        <button className="btn" style={{ padding: '4px 12px', fontSize: 12.5 }} disabled={!phone} onClick={() => handleCopyAndOpen(student, phone)}>
                          Copy & Mở Zalo
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {tab !== 'zalo' && (
            <div>
              {tab === 'email' && (
                <div style={{ marginBottom: 8 }}>
                  <label>Tiêu đề email</label>
                  <input value={settings.emailSubject} onChange={(e) => setField('emailSubject', e.target.value)} />
                  <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    Nội dung email là khung soạn ở Phần A. Gửi miễn phí qua Gmail của cô (tối đa khoảng 500 email/ngày); cần cài đặt một lần, xem SETUP_EMAIL.md.
                  </p>
                </div>
              )}
              {tab === 'auto' && (<>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0 14px' }}>
                <div>
                  <label>Webhook URL (n8n, Make.com, Zapier, API Zalo ZNS/SMS...)</label>
                  <input value={webhook.url} onChange={(e) => setWebhook((w) => ({ ...w, url: e.target.value }))} placeholder="https://..." />
                </div>
                <div>
                  <label>Authorization Header / Secret Token (tùy chọn)</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={webhook.token}
                    onChange={(e) => setWebhook((w) => ({ ...w, token: e.target.value }))}
                    placeholder="VD: Bearer xxxxx"
                  />
                </div>
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                Cấu hình được lưu trên trình duyệt này. Webhook cần cho phép CORS từ trang web này. Hệ thống gửi POST JSON gồm ma_hs, ho_ten, so_dien_thoai,
                tin_nhan_da_render, cách nhau 500ms mỗi tin.
              </p>
              </>)}

              {progress && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>
                    {running ? `Đang gửi ${progress.done}/${progress.total}...` : `Đã xử lý ${progress.done}/${progress.total}`}
                  </div>
                  <div style={{ height: 10, background: 'var(--border)', borderRadius: 999, overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                        background: 'var(--primary)',
                        transition: 'width .2s',
                      }}
                    />
                  </div>
                </div>
              )}
              {summary && !running && (
                <div className="explanation" style={{ marginBottom: 12 }}>
                  Hoàn tất: <b style={{ color: 'var(--success)' }}>{summary.ok} thành công</b>,{' '}
                  <b style={{ color: 'var(--danger)' }}>{summary.fail} thất bại</b>.
                  {summary.fail > 0 && ' Bấm "Gửi lại" ở từng dòng lỗi để thử lại.'}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                <button className="btn" onClick={handleSendBatch} disabled={running || selectedCount === 0}>
                  🚀 {tab === 'email' ? 'Gửi email cho' : 'Gửi tự động cho'} {selectedCount} học sinh
                </button>
                {running && (
                  <button className="btn danger" onClick={() => (stopRef.current = true)}>
                    ⏹ Dừng
                  </button>
                )}
              </div>

              <table className="list">
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input
                        type="checkbox"
                        style={{ width: 'auto', marginBottom: 0 }}
                        checked={allSelected}
                        disabled={running || selectable.length === 0}
                        onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((r) => r.student.id)) : new Set())}
                      />
                    </th>
                    <th>Mã HS</th>
                    <th>Họ tên</th>
                    <th>{tab === 'email' ? 'Gmail' : 'SĐT'}</th>
                    <th>Trạng thái</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ student, phone, email }) => {
                    const st = sendStates[student.id]
                    const ok = tab === 'email' ? !!email : !!phone
                    return (
                      <tr key={student.id}>
                        <td>
                          <input
                            type="checkbox"
                            style={{ width: 'auto', marginBottom: 0 }}
                            checked={selected.has(student.id) && ok}
                            disabled={running || !ok}
                            onChange={() => toggleSelect(student.id)}
                          />
                        </td>
                        <td>{student.student_code}</td>
                        <td>{student.full_name}</td>
                        <td>{tab === 'email' ? email || <span style={{ color: 'var(--danger)' }}>Chưa có Gmail</span> : phone || <span style={{ color: 'var(--danger)' }}>Thiếu / sai SĐT</span>}</td>
                        <td>
                          {!st && reminded.includes(student.id) && <span className="badge correct">Đã nhắc</span>}
                          {!st && !reminded.includes(student.id) && <span className="badge">Chờ gửi</span>}
                          {st?.status === 'sending' && <span className="badge pink">Đang gửi...</span>}
                          {st?.status === 'success' && <span className="badge correct">Thành công</span>}
                          {st?.status === 'failed' && (
                            <span className="badge wrong" title={st.error}>
                              Thất bại{st.error ? ` — ${st.error}` : ''}
                            </span>
                          )}
                        </td>
                        <td>
                          {st?.status === 'failed' && (
                            <button className="btn secondary" style={{ padding: '4px 12px', fontSize: 12.5 }} disabled={running} onClick={() => handleRetry(student, phone)}>
                              Gửi lại
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1100,
            maxWidth: '90vw',
            padding: '10px 18px',
            borderRadius: 'var(--radius-sm)',
            boxShadow: 'var(--shadow-lg)',
            fontWeight: 600,
            fontSize: 14,
            color: 'white',
            background: toast.kind === 'ok' ? 'var(--success)' : 'var(--danger)',
          }}
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}
