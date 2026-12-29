import { useState } from 'react'

export type NavStatus = 'done' | 'partial' | 'todo'
export interface NavItem {
  id: string
  no: number
  status: NavStatus
  flagged: boolean
}
export interface NavGroup {
  title: string
  items: NavItem[]
}

const STATUS_TEXT: Record<NavStatus, string> = { done: 'đã làm', partial: 'làm chưa đủ ý', todo: 'chưa làm' }

/** Bảng chọn câu: cột bên phải trên máy tính, khay kéo lên từ cạnh dưới trên điện thoại. */
export default function ExamQuestionNav({
  groups,
  onJump,
  onSubmit,
  submitting,
}: {
  groups: NavGroup[]
  onJump: (id: string) => void
  onSubmit: () => void
  submitting: boolean
}) {
  const [open, setOpen] = useState(false)
  const all = groups.flatMap((g) => g.items)
  const done = all.filter((i) => i.status === 'done').length
  const flagged = all.filter((i) => i.flagged).length

  return (
    <aside className={`exam-nav ${open ? 'open' : ''}`} aria-label="Danh sách câu hỏi">
      <div className="exam-nav-bar">
        <button type="button" className="btn secondary exam-nav-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Đóng ▾' : 'Danh sách câu ▴'}
        </button>
        <span className="exam-nav-count">
          Đã làm <b>{done}/{all.length}</b>
          {flagged > 0 && <> · 🚩 {flagged}</>}
        </span>
        <button type="button" className="btn" onClick={onSubmit} disabled={submitting}>
          {submitting ? 'Đang nộp...' : 'Nộp bài'}
        </button>
      </div>
      <div className="exam-nav-body">
        {groups.map((g) => (
          <div key={g.title}>
            {groups.length > 1 && <div className="exam-nav-title">{g.title}</div>}
            <div className="exam-nav-grid">
              {g.items.map((i) => (
                <button
                  type="button"
                  key={i.id}
                  className={`exam-nav-item ${i.status} ${i.flagged ? 'flagged' : ''}`}
                  aria-label={`Câu ${i.no}, ${STATUS_TEXT[i.status]}${i.flagged ? ', đánh dấu xem lại' : ''}`}
                  onClick={() => {
                    setOpen(false)
                    onJump(i.id)
                  }}
                >
                  {i.no}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="exam-nav-legend">
          <span><i className="done" /> Đã làm</span>
          <span><i className="partial" /> Chưa đủ ý</span>
          <span><i /> Chưa làm</span>
          <span><i className="flagged" /> Xem lại</span>
        </div>
      </div>
    </aside>
  )
}
