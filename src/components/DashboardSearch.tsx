import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { ClassRoom } from '../types'
import Icon, { IconName } from './Icon'

interface Item {
  key: string
  icon: IconName
  title: string
  note: string
  to?: string // trang trong web
  href?: string // link bài giảng bên ngoài
}

const MAX_RESULTS = 8
/** Bỏ dấu để gõ "ham so" vẫn tìm ra "Hàm số" */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

/** Tìm trong đề thi, bài giảng và lớp của giáo viên. Dữ liệu chỉ tải một lần, khi bấm vào ô tìm kiếm. */
export default function DashboardSearch({ classes }: { classes: ClassRoom[] }) {
  const { teacher } = useAuth()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Item[] | null>(null)
  const [failed, setFailed] = useState(false)
  const loadingRef = useRef(false)

  async function load() {
    if (items || loadingRef.current) return
    loadingRef.current = true
    setFailed(false)
    const [ex, ls] = await Promise.all([
      supabase
        .from('exams')
        .select('id, title, classes(class_name)')
        .eq('teacher_id', teacher!.id)
        .order('created_at', { ascending: false }),
      supabase.from('lessons').select('id, title, link, chapters!inner(title, grade, teacher_id)').eq('chapters.teacher_id', teacher!.id),
    ])
    loadingRef.current = false
    if (ex.error || ls.error) return setFailed(true)
    setItems([
      ...(ex.data as any[]).map((e) => ({
        key: `e${e.id}`,
        icon: 'file' as const,
        title: e.title,
        note: `Đề thi ${e.classes?.class_name || ''}`,
        to: `/teacher/exams/${e.id}/results`,
      })),
      ...(ls.data as any[]).map((l) => ({
        key: `l${l.id}`,
        icon: 'play' as const,
        title: l.title,
        note: `Bài giảng khối ${l.chapters?.grade || ''}, ${l.chapters?.title || ''}`,
        // Chỉ mở link web; bài chưa có link hợp lệ thì về trang Bài giảng
        ...(/^https?:\/\//i.test(l.link || '') ? { href: l.link } : { to: '/teacher/lessons' }),
      })),
    ])
  }

  const words = fold(query).split(/\s+/).filter(Boolean)
  const all: Item[] = [
    ...classes.map((c) => ({
      key: `c${c.id}`,
      icon: 'users' as const,
      title: c.class_name,
      note: `Lớp, mã ${c.class_code}`,
      to: `/teacher/classes/${c.id}`,
    })),
    ...(items || []),
  ]
  const found = words.length
    ? all.filter((i) => {
        const text = fold(`${i.title} ${i.note}`)
        return words.every((w) => text.includes(w))
      })
    : []

  const row = (i: Item) => (
    <>
      <Icon name={i.icon} size={18} />
      <span><b>{i.title}</b><small>{i.note}</small></span>
    </>
  )

  return (
    <div
      className="td-search"
      role="search"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      <Icon name="search" />
      <input
        type="search"
        aria-label="Tìm bài giảng, đề thi, lớp học"
        placeholder="Tìm bài giảng, đề thi..."
        value={query}
        onFocus={() => {
          setOpen(true)
          load()
        }}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
      />
      {open && words.length > 0 && (
        <div className="td-results">
          {found.slice(0, MAX_RESULTS).map((i) =>
            i.href ? (
              <a key={i.key} href={i.href} target="_blank" rel="noreferrer">{row(i)}</a>
            ) : (
              <Link key={i.key} to={i.to!}>{row(i)}</Link>
            ),
          )}
          {found.length > MAX_RESULTS && <p>Còn {found.length - MAX_RESULTS} kết quả. Gõ thêm chữ để thu hẹp.</p>}
          {failed && <p>Chưa tải được đề thi và bài giảng. Kiểm tra mạng rồi bấm lại vào ô tìm kiếm.</p>}
          {!failed && !items && <p>Đang tìm...</p>}
          {items && found.length === 0 && <p>Không tìm thấy "{query.trim()}".</p>}
        </div>
      )}
    </div>
  )
}
