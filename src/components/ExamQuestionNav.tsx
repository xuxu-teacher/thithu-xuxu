import { useEffect, useState } from 'react'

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
  // Điện thoại: cuộn xuống đọc đề thì ẩn thanh dưới cho rộng, cuộn lên hoặc tới cuối đề thì hiện lại
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      const atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 80
      if (atEnd || y < 40) setHidden(false)
      else if (Math.abs(y - last) < 12) return
      else setHidden(y > last)
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const all = groups.flatMap((g) => g.items)

  // Câu đang xem: câu cuối cùng đã cuộn qua 1/3 trên của màn hình
  const [current, setCurrent] = useState<string | null>(null)
  const ids = all.map((i) => i.id).join(',')
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const list = ids.split(',')
      let found = list[0]
      for (const id of list) {
        const el = document.getElementById(`cau-${id}`)
        if (!el || el.getBoundingClientRect().top > window.innerHeight / 3) break
        found = id
      }
      setCurrent(found)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [ids])

  const done = all.filter((i) => i.status === 'done').length
  const flagged = all.filter((i) => i.flagged).length

  return (
    <>
    {open && <div className="exam-nav-backdrop" onClick={() => setOpen(false)} />}
    <aside
      className={`exam-nav ${open ? 'open' : ''} ${hidden && !open ? 'tucked' : ''}`}
      aria-label="Danh sách câu hỏi"
      onFocus={() => setHidden(false)}
    >
      <div className="exam-nav-bar">
        <button type="button" className="btn secondary exam-nav-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Đóng ▾' : 'Danh sách câu ▴'}
        </button>
        <span className="exam-nav-count">
          Đã làm <b>{done}/{all.length}</b>
          {flagged > 0 && <> · 🚩 {flagged}</>}
        </span>
        <button type="button" className="btn accent exam-nav-submit" onClick={onSubmit} disabled={submitting}>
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
                  className={`exam-nav-item ${i.status} ${i.flagged ? 'flagged' : ''} ${i.id === current ? 'current' : ''}`}
                  aria-current={i.id === current ? 'true' : undefined}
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
          <span><i className="current" /> Đang xem</span>
        </div>
      </div>
    </aside>
    </>
  )
}
