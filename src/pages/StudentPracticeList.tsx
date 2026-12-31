import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { callRpc } from '../utils/net'
import LoadError from '../components/LoadError'
import { CategoryBadge, CategoryPills } from '../components/ExamCategory'
import { CategoryFilter, categoryFilters, matchCategory } from '../utils/examCategory'
import { useAuth } from '../context/AuthContext'
import { PracticeExam } from '../types'

export default function StudentPracticeList() {
  const { student } = useAuth()
  const [rows, setRows] = useState<PracticeExam[]>([])
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data, error } = await callRpc<PracticeExam[]>('list_practice_exams', { p_class_id: student!.class_id }, { retries: 2 })
      setLoadErr(error?.message ?? null)
      setRows(data || [])
      setLoading(false)
    }
    if (student) load()
  }, [student, reloadKey])

  return (
    <div className="container">
      <PageHeader back={[{ to: '/student/dashboard', label: 'Bài thi' }]} title="Đề thi thử, luyện tự do">
        <p style={{ fontSize: 13 }}>
          Làm bao nhiêu lần cũng được, tự chấm điểm ngay khi nộp — không tính vào điểm chính thức, không ảnh hưởng
          gì đến kết quả các đợt kiểm tra thật.
        </p>
      </PageHeader>

      <div className="card">
        {loading && <p>Đang tải...</p>}
        {!loading && loadErr && <LoadError message={loadErr} onRetry={() => setReloadKey((k) => k + 1)} />}
        {!loading && !loadErr && rows.length === 0 && <p style={{ color: 'var(--muted)' }}>Chưa có đề thi thử nào được tạo.</p>}
        {categoryFilters(rows, true).length > 2 && (
          <div style={{ marginBottom: 12 }}>
            <CategoryPills exams={rows} value={filter} onChange={setFilter} hideEmpty />
          </div>
        )}
        {rows.filter((r) => matchCategory(r, filter)).map((r) => (
          <div key={r.id} className="tf-row">
            <div style={{ flex: 1 }}>
              <CategoryBadge exam={r} />
              <b style={{ display: 'block', marginTop: 4 }}>{r.title}</b>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>
                {r.question_count} câu · gợi ý {r.duration_minutes} phút
              </p>
            </div>
            <Link to={`/student/practice/${r.id}`} className="btn">
              Làm bài
            </Link>
          </div>
        ))}
      </div>
    </div>
  )
}
