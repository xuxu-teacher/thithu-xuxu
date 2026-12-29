import { useEffect, useState } from 'react'
import PageHeader from '../components/PageHeader'
import { callRpc } from '../utils/net'
import LoadError from '../components/LoadError'
import { useAuth } from '../context/AuthContext'

interface Row {
  chapter_id: string
  chapter_title: string
  chapter_order: number
  lesson_id: string
  lesson_title: string
  lesson_link: string
  lesson_order: number
  exam_file_link: string | null
  solution_file_link: string | null
}

export default function StudentLessons() {
  const { student } = useAuth()
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data, error } = await callRpc<Row[]>('get_student_lessons', { p_student_id: student!.id }, { retries: 2 })
      setLoadErr(error?.message ?? null)
      setRows(data || [])
      setLoading(false)
    }
    load()
  }, [student, reloadKey])

  const chapterMap = new Map<string, { title: string; lessons: Row[] }>()
  for (const r of rows) {
    if (!chapterMap.has(r.chapter_id)) chapterMap.set(r.chapter_id, { title: r.chapter_title, lessons: [] })
    chapterMap.get(r.chapter_id)!.lessons.push(r)
  }

  return (
    <div className="container">
      <PageHeader back={[{ to: '/student/dashboard', label: 'Bài thi' }]} title="Bài giảng">
        <p style={{ fontSize: 13 }}>Toàn bộ bài giảng theo chương do giáo viên của lớp bạn biên soạn.</p>
      </PageHeader>

      {loading && <div className="card">Đang tải...</div>}

      {!loading && loadErr && <LoadError message={loadErr} onRetry={() => setReloadKey((k) => k + 1)} />}

      {!loading && !loadErr && chapterMap.size === 0 && (
        <div className="card">
          <p style={{ color: 'var(--muted)' }}>Chưa có bài giảng nào được đăng.</p>
        </div>
      )}

      {[...chapterMap.entries()].map(([chapterId, ch]) => (
        <div className="card" key={chapterId}>
          <h3>{ch.title}</h3>
          {ch.lessons.map((l) => (
            <div className="tf-row" key={l.lesson_id}>
              <span style={{ flex: 1 }}>{l.lesson_title}</span>
              <a href={l.lesson_link} target="_blank" rel="noreferrer" className="btn secondary" style={{ padding: '6px 14px', fontSize: 13 }}>
                Xem bài giảng →
              </a>
              {l.exam_file_link && (
                <a href={l.exam_file_link} target="_blank" rel="noreferrer" className="btn secondary" style={{ padding: '6px 14px', fontSize: 13 }}>
                  📄 Tải đề
                </a>
              )}
              {l.solution_file_link && (
                <a href={l.solution_file_link} target="_blank" rel="noreferrer" className="btn secondary" style={{ padding: '6px 14px', fontSize: 13 }}>
                  📝 Tải lời giải
                </a>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
